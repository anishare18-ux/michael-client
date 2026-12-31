//! Интеграция с Spotify Web API (авторизация Authorization Code + PKCE).
//!
//! Приложение не хранит Client Secret: пользователь создаёт собственное приложение
//! в Spotify Developer Dashboard и указывает только Client ID. Вход выполняется в
//! системном браузере, код возвращается на локальный loopback-адрес 127.0.0.1.
//!
//! Spotify не отдаёт третьим сторонам аудиопоток для полноценного воспроизведения:
//! каталог, поиск, топы и плейлисты используются как витрина, а прослушивание
//! продолжается в приложении Spotify. Если у трека всё же есть `preview_url`,
//! «Michael CLIENT» может проиграть 30-секундное превью.

use crate::models::{
    now_ms, SpotifyAlbum, SpotifyAlbumDetail, SpotifyArtist, SpotifyArtistDetail, SpotifyPlaylist,
    SpotifyPlaylistDetail, SpotifySearchResult, SpotifySearchTotals, SpotifyStatus, Track,
};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

const AUTHORIZE_URL: &str = "https://accounts.spotify.com/authorize";
const TOKEN_URL: &str = "https://accounts.spotify.com/api/token";
const API_BASE: &str = "https://api.spotify.com/v1";
const SCOPES: &str = "user-read-private user-read-email user-top-read user-read-recently-played playlist-read-private user-library-read";

static LOGIN_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SpotifySession {
    client_id: String,
    access_token: String,
    refresh_token: String,
    expires_at_ms: i64,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    product: Option<String>,
}

fn session_path(data_dir: &Path) -> PathBuf {
    data_dir.join("spotify_session.json")
}

fn client_path(data_dir: &Path) -> PathBuf {
    data_dir.join("spotify_client.json")
}

fn read_saved_client_id(data_dir: &Path) -> Option<String> {
    let raw = fs::read_to_string(client_path(data_dir)).ok()?;
    let value: Value = serde_json::from_str(&raw).ok()?;
    let client_id = value.get("clientId").and_then(Value::as_str)?.trim().to_string();
    if valid_client_id(&client_id) {
        Some(client_id)
    } else {
        None
    }
}

/// Запоминает Client ID, чтобы пользователю не приходилось вводить его повторно
/// после выхода из аккаунта. Client Secret не используется и не хранится.
fn remember_client_id(data_dir: &Path, client_id: &str) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(&json!({ "clientId": client_id }))
        .map_err(|e| format!("Не удалось сохранить Client ID: {e}"))?;
    fs::write(client_path(data_dir), raw).map_err(|e| format!("Не удалось сохранить Client ID: {e}"))
}

fn read_session(data_dir: &Path) -> Option<SpotifySession> {
    let raw = fs::read_to_string(session_path(data_dir)).ok()?;
    serde_json::from_str::<SpotifySession>(&raw).ok()
}

fn write_session(data_dir: &Path, session: &SpotifySession) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(session).map_err(|e| format!("Не удалось сохранить сессию Spotify: {e}"))?;
    let path = session_path(data_dir);
    let tmp = data_dir.join("spotify_session.json.tmp");
    fs::write(&tmp, raw).map_err(|e| format!("Не удалось сохранить сессию Spotify: {e}"))?;
    fs::rename(&tmp, &path).or_else(|_| {
        let _ = fs::remove_file(&path);
        fs::rename(&tmp, &path)
    }).map_err(|e| format!("Не удалось сохранить сессию Spotify: {e}"))
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .build()
}

fn random_token(bytes: usize) -> String {
    let mut buffer = vec![0u8; bytes];
    if getrandom::getrandom(&mut buffer).is_err() {
        // Практически недостижимый запасной путь: используем время и счётчик.
        let seed = now_ms() as u128 ^ (LOGIN_SEQ.load(Ordering::SeqCst) as u128);
        for (index, byte) in buffer.iter_mut().enumerate() {
            *byte = (seed.rotate_left((index as u32) * 7) & 0xff) as u8;
        }
    }
    URL_SAFE_NO_PAD.encode(buffer)
}

pub fn pkce_challenge(verifier: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(hasher.finalize())
}

fn valid_client_id(client_id: &str) -> bool {
    let len = client_id.len();
    (16..=64).contains(&len)
        && client_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric())
}

fn valid_range(range: &str) -> bool {
    matches!(range, "short_term" | "medium_term" | "long_term")
}

// ---------------------------------------------------------------------------
// Статус и сессия
// ---------------------------------------------------------------------------

pub fn status(data_dir: &Path) -> SpotifyStatus {
    match read_session(data_dir) {
        Some(session) => SpotifyStatus {
            connected: true,
            client_id: Some(session.client_id),
            display_name: session.display_name,
            product: session.product,
        },
        None => SpotifyStatus {
            connected: false,
            client_id: read_saved_client_id(data_dir),
            display_name: None,
            product: None,
        },
    }
}

pub fn logout(data_dir: &Path) {
    let _ = fs::remove_file(session_path(data_dir));
}

pub fn cancel_login() {
    LOGIN_SEQ.fetch_add(1, Ordering::SeqCst);
}

// ---------------------------------------------------------------------------
// Авторизация (Authorization Code with PKCE)
// ---------------------------------------------------------------------------

fn token_request(form: &[(&str, &str)]) -> Result<Value, String> {
    let response = agent()
        .post(TOKEN_URL)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_form(form);
    match response {
        Ok(resp) => resp
            .into_json::<Value>()
            .map_err(|e| format!("Некорректный ответ Spotify при получении токена: {e}")),
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            let detail = serde_json::from_str::<Value>(&body)
                .ok()
                .and_then(|v| {
                    v.get("error_description")
                        .and_then(Value::as_str)
                        .or_else(|| v.get("error").and_then(Value::as_str))
                        .map(str::to_string)
                })
                .unwrap_or_else(|| format!("код {code}"));
            Err(format!("Spotify отклонил авторизацию: {detail}"))
        }
        Err(ureq::Error::Transport(err)) => Err(format!("Нет связи с сервером авторизации Spotify: {err}")),
    }
}

fn parse_query(query: &str) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    for chunk in query.split('&') {
        if chunk.is_empty() {
            continue;
        }
        let (key, value) = chunk.split_once('=').unwrap_or((chunk, ""));
        let decode = |raw: &str| -> String {
            let spaced = raw.replace('+', " ");
            urlencoding::decode(&spaced)
                .map(|text| text.into_owned())
                .unwrap_or(spaced)
        };
        pairs.push((decode(key), decode(value)));
    }
    pairs
}

/// Разбирает строку запроса callback-адреса: `code=...&state=...` или `error=...`.
fn parse_callback(query: &str) -> (Option<String>, Option<String>, Option<String>) {
    let pairs = parse_query(query);
    let get = |name: &str| pairs.iter().find(|(key, _)| key == name).map(|(_, value)| value.clone());
    (get("code"), get("state"), get("error"))
}

fn html_page(title: &str, message: &str) -> String {
    format!(
        "<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><title>{title}</title><style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0e1f;color:#eef1ff;font-family:Segoe UI,Arial,sans-serif}}main{{max-width:460px;padding:32px 36px;border-radius:22px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);text-align:center}}h1{{font-size:22px;margin:0 0 10px}}p{{margin:0;color:#b9c0e0;line-height:1.55}}</style></head><body><main><h1>{title}</h1><p>{message}</p></main></body></html>"
    )
}

/// Открывает страницу авторизации Spotify в системном браузере и ждёт редирект
/// на loopback-адрес. Блокирующая функция: вызывается из отдельного потока.
pub fn login(data_dir: &Path, client_id: Option<&str>) -> Result<SpotifyStatus, String> {
    let client_id = client_id
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| read_saved_client_id(data_dir))
        .ok_or_else(|| "Сначала укажите Client ID приложения Spotify.".to_string())?;
    let client_id = client_id.as_str();
    if !valid_client_id(client_id) {
        return Err("Client ID Spotify должен состоять из 16–64 латинских букв, цифр, дефиса или подчёркивания.".to_string());
    }
    cancel_login();
    // Сначала пробуем занять порт 8000 — именно этот адрес указан в инструкции
    // (http://127.0.0.1:8000/callback), поэтому Redirect URI совпадёт посимвольно.
    // Если порт занят, берём любой свободный: для loopback в PKCE Spotify разрешает
    // произвольный порт при том же пути /callback.
    let listener = TcpListener::bind("127.0.0.1:8000")
        .or_else(|_| TcpListener::bind("127.0.0.1:0"))
        .map_err(|e| format!("Не удалось открыть локальный порт для входа: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let verifier = random_token(64);
    let challenge = pkce_challenge(&verifier);
    let state = random_token(16);
    let seq = LOGIN_SEQ.fetch_add(1, Ordering::SeqCst) + 1;

    let auth_url = format!(
        "{AUTHORIZE_URL}?client_id={}&response_type=code&redirect_uri={}&code_challenge_method=S256&code_challenge={}&state={}&scope={}",
        urlencoding::encode(client_id),
        urlencoding::encode(&redirect_uri),
        urlencoding::encode(&challenge),
        urlencoding::encode(&state),
        urlencoding::encode(SCOPES),
    );
    crate::system::open_url(&auth_url)?;

    let deadline = Instant::now() + Duration::from_secs(180);
    let mut code: Option<String> = None;
    let mut auth_error: Option<String> = None;
    while Instant::now() < deadline {
        if LOGIN_SEQ.load(Ordering::SeqCst) != seq {
            return Err("Вход в Spotify отменён.".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut buffer = [0u8; 8192];
                let read = stream.read(&mut buffer).unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..read]);
                let first_line = request.lines().next().unwrap_or("");
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or("");
                let target = parts.next().unwrap_or("");
                if method != "GET" || !target.starts_with("/callback") {
                    let body = html_page("Michael CLIENT", "Этот адрес используется только для возврата из Spotify.");
                    let response = format!(
                        "HTTP/1.1 404 Not Found\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(), body
                    );
                    let _ = stream.write_all(response.as_bytes());
                    continue;
                }
                let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
                let (got_code, got_state, got_error) = parse_callback(query);
                let failed = got_error.is_some() || got_state.as_deref() != Some(state.as_str());
                let body = if failed {
                    html_page("Не удалось войти", "Доступ не предоставлен или срок ожидания истёк. Вернитесь в «Michael CLIENT» и попробуйте снова.")
                } else {
                    html_page("Готово!", "Вход в Spotify подтверждён. Эту вкладку можно закрыть и вернуться в «Michael CLIENT».")
                };
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(), body
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
                if let Some(error) = got_error {
                    auth_error = Some(if error == "access_denied" {
                        "Доступ к Spotify не предоставлен.".to_string()
                    } else {
                        format!("Spotify вернул ошибку авторизации: {error}")
                    });
                } else if got_state.as_deref() != Some(state.as_str()) {
                    auth_error = Some("Проверка состояния авторизации не пройдена. Попробуйте снова.".to_string());
                } else {
                    code = got_code;
                }
                break;
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(err) => return Err(format!("Ошибка ожидания входа: {err}")),
        }
    }
    if let Some(error) = auth_error {
        return Err(error);
    }
    let Some(code) = code else {
        return Err("Время ожидания входа в Spotify истекло (3 минуты). Попробуйте снова.".to_string());
    };
    if LOGIN_SEQ.load(Ordering::SeqCst) != seq {
        return Err("Вход в Spotify отменён.".to_string());
    }

    let token = token_request(&[
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("redirect_uri", &redirect_uri),
        ("client_id", client_id),
        ("code_verifier", &verifier),
    ])?;
    let access_token = token
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or_else(|| "Spotify не вернул токен доступа.".to_string())?
        .to_string();
    let refresh_token = token
        .get("refresh_token")
        .and_then(Value::as_str)
        .ok_or_else(|| "Spotify не вернул токен обновления. Разрешите доступ заново.".to_string())?
        .to_string();
    let expires_in = token.get("expires_in").and_then(Value::as_i64).unwrap_or(3600);

    let profile = {
        let resp = agent()
            .get(&format!("{API_BASE}/me"))
            .set("Authorization", &format!("Bearer {access_token}"))
            .set("Accept", "application/json")
            .call();
        match resp {
            Ok(r) => r.into_json::<Value>().ok(),
            Err(ureq::Error::Status(_, r)) => r.into_json::<Value>().ok(),
            Err(ureq::Error::Transport(err)) => {
                return Err(format!("Не удалось получить профиль Spotify: {err}"));
            }
        }
    };
    let display_name = profile
        .as_ref()
        .and_then(|p| p.get("display_name").and_then(Value::as_str).map(str::to_string))
        .filter(|name| !name.trim().is_empty());
    let product = profile
        .as_ref()
        .and_then(|p| p.get("product").and_then(Value::as_str).map(str::to_string));

    let session = SpotifySession {
        client_id: client_id.to_string(),
        access_token,
        refresh_token,
        expires_at_ms: now_ms() + (expires_in - 60).max(30) * 1000,
        display_name,
        product,
    };
    let _ = remember_client_id(data_dir, client_id);
    write_session(data_dir, &session)?;
    Ok(status(data_dir))
}

/// Сохраняет Client ID без входа — например, чтобы подготовить подключение.
pub fn save_client_id(data_dir: &Path, client_id: &str) -> Result<SpotifyStatus, String> {
    let client_id = client_id.trim();
    if !valid_client_id(client_id) {
        return Err("Client ID Spotify должен состоять из 16–64 латинских букв, цифр, дефиса или подчёркивания.".to_string());
    }
    remember_client_id(data_dir, client_id)?;
    Ok(status(data_dir))
}

fn refresh_session(data_dir: &Path, session: &SpotifySession) -> Result<SpotifySession, String> {
    let token = token_request(&[
        ("grant_type", "refresh_token"),
        ("refresh_token", &session.refresh_token),
        ("client_id", &session.client_id),
    ])
    .map_err(|err| format!("{err}. Подключите Spotify заново в настройках."))?;
    let access_token = token
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or_else(|| "Spotify не вернул новый токен. Подключите Spotify заново.".to_string())?
        .to_string();
    let refresh_token = token
        .get("refresh_token")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| session.refresh_token.clone());
    let expires_in = token.get("expires_in").and_then(Value::as_i64).unwrap_or(3600);
    let updated = SpotifySession {
        access_token,
        refresh_token,
        expires_at_ms: now_ms() + (expires_in - 60).max(30) * 1000,
        ..session.clone()
    };
    write_session(data_dir, &updated)?;
    Ok(updated)
}

fn ensure_access_token(data_dir: &Path) -> Result<String, String> {
    let session = read_session(data_dir).ok_or_else(|| "Spotify не подключён. Укажите Client ID и войдите в настройках.".to_string())?;
    if session.expires_at_ms > now_ms() + 15_000 {
        return Ok(session.access_token);
    }
    let updated = refresh_session(data_dir, &session)?;
    Ok(updated.access_token)
}

fn api_error(code: u16, body: &str, path: &str) -> String {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|value| {
            value
                .get("error")
                .and_then(|error| error.get("message").and_then(Value::as_str))
                .map(str::to_string)
        })
        .unwrap_or_default();
    match code {
        401 => "Сессия Spotify истекла. Подключите Spotify заново в настройках.".to_string(),
        403 => "Spotify запретил доступ к этому ресурсу (код 403). Проверьте права приложения и аккаунта.".to_string(),
        404 if path.starts_with("/playlists/") => "Spotify не отдаёт этот плейлист через API (код 404): редакционные и чужие подборки закрыты.".to_string(),
        404 => "Spotify не нашёл запрошенный ресурс (код 404).".to_string(),
        429 => "Слишком много запросов к Spotify. Подождите немного и повторите.".to_string(),
        _ => {
            if detail.is_empty() {
                format!("Spotify API ответил кодом {code}.")
            } else {
                format!("Spotify API ответил кодом {code}: {detail}")
            }
        }
    }
}

fn api_get_once(access_token: &str, path: &str) -> Result<Value, (Option<u16>, String)> {
    let url = format!("{API_BASE}{path}");
    let response = agent()
        .get(&url)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("Accept", "application/json")
        .call();
    match response {
        Ok(resp) => resp
            .into_json::<Value>()
            .map_err(|e| (None, format!("Некорректный ответ Spotify API: {e}"))),
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            Err((Some(code), api_error(code, &body, path)))
        }
        Err(ureq::Error::Transport(err)) => Err((None, format!("Нет связи с Spotify API: {err}"))),
    }
}

fn api_get(data_dir: &Path, path: &str) -> Result<Value, String> {
    let token = ensure_access_token(data_dir)?;
    match api_get_once(&token, path) {
        Ok(value) => Ok(value),
        Err((Some(401), _)) => {
            // Токен мог быть отозван — обновляем принудительно и повторяем один раз.
            let session = read_session(data_dir).ok_or_else(|| "Spotify не подключён. Подключите его заново в настройках.".to_string())?;
            let updated = refresh_session(data_dir, &session)?;
            api_get_once(&updated.access_token, path).map_err(|(_, message)| message)
        }
        Err((_, message)) => Err(message),
    }
}

// ---------------------------------------------------------------------------
// Преобразование ответов Spotify в модели «Michael CLIENT»
// ---------------------------------------------------------------------------

fn https_url(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|url| url.starts_with("https://"))
        .map(str::to_string)
}

fn largest_image(value: &Value) -> Option<String> {
    let images = value.get("images").and_then(Value::as_array)?;
    let mut best: Option<(i64, String)> = None;
    for image in images {
        let Some(url) = https_url(image.get("url")) else {
            continue;
        };
        let width = image.get("width").and_then(Value::as_i64).unwrap_or(0);
        if best.as_ref().map(|(best_width, _)| width > *best_width).unwrap_or(true) {
            best = Some((width, url));
        }
    }
    best.map(|(_, url)| url)
}

fn artists_joined(value: &Value) -> String {
    let names: Vec<String> = value
        .get("artists")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|artist| artist.get("name").and_then(Value::as_str))
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    if names.is_empty() {
        "Неизвестный исполнитель".to_string()
    } else {
        names.join(", ")
    }
}

fn year_from_date(date: &str) -> Option<i64> {
    let year = date.trim().get(0..4)?;
    year.parse::<i64>().ok()
}

/// Преобразует объект трека Spotify (полный или упрощённый с вложенным `album`) в `Track`.
pub fn track_from_json(value: &Value, now: i64) -> Option<Track> {
    if value.get("is_local").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    if let Some(kind) = value.get("type").and_then(Value::as_str) {
        if kind != "track" {
            return None;
        }
    }
    let id = value.get("id").and_then(Value::as_str).map(str::trim)?;
    if !valid_id(id) {
        return None;
    }
    let title = value.get("name").and_then(Value::as_str).map(str::trim).filter(|name| !name.is_empty())?;
    let album = value.get("album").filter(|album| album.is_object());
    let album_name = album
        .and_then(|a| a.get("name").and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string();
    let album_artist = album.map(artists_joined).unwrap_or_default();
    let cover_url = album
        .and_then(largest_image)
        .or_else(|| largest_image(value));
    let year = album
        .and_then(|a| a.get("release_date").and_then(Value::as_str))
        .or_else(|| value.get("release_date").and_then(Value::as_str))
        .and_then(year_from_date);
    let source_url = https_url(value.get("external_urls").and_then(|urls| urls.get("spotify")))
        .filter(|url| url.starts_with("https://open.spotify.com/"))
        .unwrap_or_else(|| format!("https://open.spotify.com/track/{id}"));
    let preview_url = https_url(value.get("preview_url"));
    let duration_ms = value.get("duration_ms").and_then(Value::as_i64).unwrap_or(0).max(0);
    Some(Track {
        id: format!("spotify:{id}"),
        provider: "spotify".to_string(),
        title: title.to_string(),
        artist: artists_joined(value),
        album: album_name,
        album_artist,
        genre: String::new(),
        duration_ms,
        year,
        track_no: value.get("track_number").and_then(Value::as_i64),
        source_url: Some(source_url),
        cover_url,
        preview_url,
        bitrate: None,
        format: Some("Spotify".to_string()),
        added_at: now,
    })
}

pub fn album_from_json(value: &Value) -> Option<SpotifyAlbum> {
    let id = value.get("id").and_then(Value::as_str).map(str::trim)?;
    if !valid_id(id) {
        return None;
    }
    let name = value.get("name").and_then(Value::as_str).map(str::trim).filter(|name| !name.is_empty())?;
    Some(SpotifyAlbum {
        id: id.to_string(),
        name: name.to_string(),
        artists: artists_joined(value),
        cover_url: largest_image(value),
        release_date: value.get("release_date").and_then(Value::as_str).unwrap_or("").to_string(),
        total_tracks: value
            .get("total_tracks")
            .and_then(Value::as_i64)
            .or_else(|| value.get("tracks").and_then(|tracks| tracks.get("total")).and_then(Value::as_i64))
            .unwrap_or(0),
    })
}

pub fn artist_from_json(value: &Value) -> Option<SpotifyArtist> {
    let id = value.get("id").and_then(Value::as_str).map(str::trim)?;
    if !valid_id(id) {
        return None;
    }
    let name = value.get("name").and_then(Value::as_str).map(str::trim).filter(|name| !name.is_empty())?;
    let genres = value
        .get("genres")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .take(6)
                .collect()
        })
        .unwrap_or_default();
    Some(SpotifyArtist {
        id: id.to_string(),
        name: name.to_string(),
        image_url: largest_image(value),
        genres,
    })
}

pub fn playlist_from_json(value: &Value) -> Option<SpotifyPlaylist> {
    let id = value.get("id").and_then(Value::as_str).map(str::trim)?;
    if !valid_id(id) {
        return None;
    }
    let name = value.get("name").and_then(Value::as_str).map(str::trim).filter(|name| !name.is_empty())?;
    let owner = value
        .get("owner")
        .and_then(|owner| owner.get("display_name").and_then(Value::as_str).or_else(|| owner.get("id").and_then(Value::as_str)))
        .unwrap_or("Spotify")
        .to_string();
    let track_count = value
        .get("items")
        .and_then(|items| items.get("total"))
        .and_then(Value::as_i64)
        .or_else(|| value.get("tracks").and_then(|tracks| tracks.get("total")).and_then(Value::as_i64))
        .unwrap_or(0);
    Some(SpotifyPlaylist {
        id: id.to_string(),
        name: name.to_string(),
        owner,
        cover_url: largest_image(value),
        track_count,
    })
}

fn full_track_with_album(item: &Value, album: &Value) -> Value {
    let mut full = item.clone();
    if let Some(object) = full.as_object_mut() {
        object.insert(
            "album".to_string(),
            json!({
                "name": album.get("name").cloned().unwrap_or(Value::Null),
                "artists": album.get("artists").cloned().unwrap_or(Value::Null),
                "images": album.get("images").cloned().unwrap_or(Value::Null),
                "release_date": album.get("release_date").cloned().unwrap_or(Value::Null),
            }),
        );
    }
    full
}

// ---------------------------------------------------------------------------
// Публичные операции каталога
// ---------------------------------------------------------------------------

/// Максимум, который Spotify отдаёт по offset: 0..=1000 (при limit=10 доступно
/// 1000 результатов на каждый тип). Февраль 2026: limit не больше 10.
pub const SEARCH_PAGE_SIZE: u32 = 10;
pub const SEARCH_MAX_OFFSET: u32 = 1000;

fn search_total(value: &Value, key: &str) -> u32 {
    value
        .get(key)
        .and_then(|block| block.get("total"))
        .and_then(Value::as_u64)
        .unwrap_or(0)
        .min(u32::MAX as u64) as u32
}

/// Достаёт `total` из каждого запрошенного типа ответа `/search`.
/// Отсутствующий тип или отсутствие `total` дают 0.
fn search_totals_from_json(value: &Value) -> SpotifySearchTotals {
    SpotifySearchTotals {
        tracks: search_total(value, "tracks"),
        artists: search_total(value, "artists"),
        albums: search_total(value, "albums"),
        playlists: search_total(value, "playlists"),
    }
}

/// Одна страница поиска Spotify. `offset` — индекс первого результата,
/// кратный 10; значения больше 1000 ограничиваются (предел Web API).
pub fn search(data_dir: &Path, query: &str, types: &str, offset: u32) -> Result<SpotifySearchResult, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("Введите поисковый запрос.".to_string());
    }
    let requested: Vec<&str> = types
        .split(',')
        .map(str::trim)
        .filter(|kind| matches!(*kind, "track" | "artist" | "album" | "playlist"))
        .collect();
    if requested.is_empty() {
        return Err("Не указан тип поиска Spotify.".to_string());
    }
    let offset = offset.min(SEARCH_MAX_OFFSET);
    let path = format!(
        "/search?q={}&type={}&limit={}&offset={}",
        urlencoding::encode(query),
        requested.join(","),
        SEARCH_PAGE_SIZE,
        offset
    );
    let value = api_get(data_dir, &path)?;
    let now = now_ms();
    let mut result = SpotifySearchResult {
        totals: search_totals_from_json(&value),
        ..SpotifySearchResult::default()
    };
    if let Some(items) = value.get("tracks").and_then(|t| t.get("items")).and_then(Value::as_array) {
        result.tracks = items.iter().filter_map(|item| track_from_json(item, now)).collect();
    }
    if let Some(items) = value.get("artists").and_then(|a| a.get("items")).and_then(Value::as_array) {
        result.artists = items.iter().filter_map(artist_from_json).collect();
    }
    if let Some(items) = value.get("albums").and_then(|a| a.get("items")).and_then(Value::as_array) {
        result.albums = items.iter().filter_map(album_from_json).collect();
    }
    if let Some(items) = value.get("playlists").and_then(|p| p.get("items")).and_then(Value::as_array) {
        result.playlists = items.iter().filter_map(playlist_from_json).collect();
    }
    Ok(result)
}

pub fn top_tracks(data_dir: &Path, range: &str) -> Result<Vec<Track>, String> {
    if !valid_range(range) {
        return Err("Неизвестный период для топ-треков Spotify.".to_string());
    }
    let value = api_get(data_dir, &format!("/me/top/tracks?time_range={range}&limit=10"))?;
    let now = now_ms();
    Ok(value
        .get("items")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(|item| track_from_json(item, now)).collect())
        .unwrap_or_default())
}

pub fn saved_tracks(data_dir: &Path) -> Result<Vec<Track>, String> {
    let value = api_get(data_dir, "/me/tracks?limit=10")?;
    let now = now_ms();
    Ok(value
        .get("items")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|entry| entry.get("track").or_else(|| entry.get("item")))
                .filter_map(|track| track_from_json(track, now))
                .collect()
        })
        .unwrap_or_default())
}

pub fn recently_played(data_dir: &Path) -> Result<Vec<Track>, String> {
    let value = api_get(data_dir, "/me/player/recently-played?limit=10")?;
    let now = now_ms();
    Ok(value
        .get("items")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|entry| entry.get("track"))
                .filter_map(|track| track_from_json(track, now))
                .collect()
        })
        .unwrap_or_default())
}

pub fn playlists(data_dir: &Path) -> Result<Vec<SpotifyPlaylist>, String> {
    let value = api_get(data_dir, "/me/playlists?limit=20")?;
    Ok(value
        .get("items")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(playlist_from_json).collect())
        .unwrap_or_default())
}

/// Сколько позиций плейлиста максимум догружаем (20 страниц по 50).
const PLAYLIST_ITEMS_LIMIT: u32 = 1000;
/// Сколько релизов исполнителя максимум догружаем (10 страниц по 10).
const ARTIST_ALBUMS_LIMIT: u32 = 100;
/// Размер страницы альбомов исполнителя — предел Spotify с февраля 2026.
const ARTIST_ALBUMS_PAGE_SIZE: u32 = 10;
/// Сколько треков альбома максимум догружаем.
const ALBUM_TRACKS_LIMIT: usize = 500;
/// Ошибка Spotify, при которой содержимое чужого плейлиста закрыто, а метаданные — нет.
fn playlist_items_restricted(error: &str) -> bool {
    error.contains("403") || error.contains("404") || error.contains("400")
}

fn playlist_tracks_from_page(value: &Value, now: i64) -> Vec<Track> {
    value
        .get("items")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|entry| entry.get("item").or_else(|| entry.get("track")))
                .filter_map(|track| track_from_json(track, now))
                .collect()
        })
        .unwrap_or_default()
}

/// Плейлист Spotify целиком: метаданные + все страницы треков (до 1000 позиций).
/// Если Spotify закрыл содержимое чужого плейлиста, возвращаем плейлист без треков,
/// чтобы интерфейс показал понятное пояснение вместо ошибки.
pub fn playlist_detail(data_dir: &Path, playlist_id: &str) -> Result<SpotifyPlaylistDetail, String> {
    if !valid_id(playlist_id) {
        return Err("Некорректный идентификатор плейлиста Spotify.".to_string());
    }
    let playlist_json = api_get(data_dir, &format!("/playlists/{playlist_id}"))?;
    let playlist = playlist_from_json(&playlist_json).ok_or_else(|| "Spotify не вернул данные плейлиста.".to_string())?;
    let now = now_ms();
    let mut tracks: Vec<Track> = Vec::new();
    let mut offset: u32 = 0;
    loop {
        let path = format!("/playlists/{playlist_id}/items?limit=50&offset={offset}&additional_types=track");
        let page = match api_get(data_dir, &path) {
            Ok(page) => page,
            Err(error) if offset == 0 && playlist_items_restricted(&error) => break,
            Err(error) => return Err(error),
        };
        let Some(items) = page.get("items").and_then(Value::as_array) else {
            break;
        };
        if items.is_empty() {
            break;
        }
        tracks.extend(playlist_tracks_from_page(&page, now));
        offset = offset.saturating_add(items.len() as u32);
        let has_next = page.get("next").and_then(Value::as_str).is_some();
        if !has_next || offset >= PLAYLIST_ITEMS_LIMIT {
            break;
        }
    }
    Ok(SpotifyPlaylistDetail { playlist, tracks })
}

fn artist_albums_page(data_dir: &Path, artist_id: &str, offset: u32) -> Result<Value, String> {
    // С февраля 2026 Spotify принимает limit не больше 10 для альбомов исполнителя
    // (раньше было 50); limit=12 приводил к ошибке 400 «Invalid limit».
    api_get(
        data_dir,
        &format!("/artists/{artist_id}/albums?include_groups=album,single&limit=10&offset={offset}"),
    )
}

/// Добавляет релизы со страницы выдачи в общий список, пропуская дубли (Spotify может
/// вернуть один и тот же релиз на стыке страниц) и записи без корректного id.
/// Возвращает true, если у выдачи есть следующая страница.
fn append_albums_page(albums: &mut Vec<SpotifyAlbum>, page: &Value) -> bool {
    let Some(items) = page.get("items").and_then(Value::as_array) else {
        return false;
    };
    for item in items {
        if let Some(album) = album_from_json(item) {
            if !albums.iter().any(|existing| existing.id == album.id) {
                albums.push(album);
            }
        }
    }
    page.get("next").and_then(Value::as_str).is_some() && !items.is_empty()
}

pub fn artist_detail(data_dir: &Path, artist_id: &str) -> Result<SpotifyArtistDetail, String> {
    if !valid_id(artist_id) {
        return Err("Некорректный идентификатор исполнителя Spotify.".to_string());
    }
    let artist_json = api_get(data_dir, &format!("/artists/{artist_id}"))?;
    let artist = artist_from_json(&artist_json).ok_or_else(|| "Spotify не вернул данные исполнителя.".to_string())?;
    let mut albums: Vec<SpotifyAlbum> = Vec::new();
    let mut offset: u32 = 0;
    while offset < ARTIST_ALBUMS_LIMIT {
        let page = artist_albums_page(data_dir, artist_id, offset)?;
        let has_more = append_albums_page(&mut albums, &page);
        offset = offset.saturating_add(ARTIST_ALBUMS_PAGE_SIZE);
        if !has_more {
            break;
        }
    }
    Ok(SpotifyArtistDetail { artist, albums })
}

/// Альбом Spotify целиком: встроенная выдача `/albums/{id}` содержит только первые
/// 20 треков, поэтому недостающие позиции догружаем страницами по 50 (до 500 треков).
pub fn album_detail(data_dir: &Path, album_id: &str) -> Result<SpotifyAlbumDetail, String> {
    if !valid_id(album_id) {
        return Err("Некорректный идентификатор альбома Spotify.".to_string());
    }
    let album_json = api_get(data_dir, &format!("/albums/{album_id}"))?;
    let album = album_from_json(&album_json).ok_or_else(|| "Spotify не вернул данные альбома.".to_string())?;
    let now = now_ms();
    let map_items = |items: &[Value]| -> Vec<Track> {
        items
            .iter()
            .filter_map(|item| track_from_json(&full_track_with_album(item, &album_json), now))
            .collect()
    };
    let mut tracks = album_json
        .get("tracks")
        .and_then(|tracks| tracks.get("items"))
        .and_then(Value::as_array)
        .map(|items| map_items(items))
        .unwrap_or_default();
    let total = album_json
        .get("tracks")
        .and_then(|tracks| tracks.get("total"))
        .and_then(Value::as_u64)
        .unwrap_or(tracks.len() as u64)
        .min(ALBUM_TRACKS_LIMIT as u64);
    let mut offset = tracks.len() as u32;
    while (tracks.len() as u64) < total {
        let page = api_get(data_dir, &format!("/albums/{album_id}/tracks?limit=50&offset={offset}"))?;
        let Some(items) = page.get("items").and_then(Value::as_array) else {
            break;
        };
        if items.is_empty() {
            break;
        }
        let before = tracks.len();
        tracks.extend(map_items(items));
        offset = offset.saturating_add(items.len() as u32);
        if tracks.len() == before {
            break;
        }
    }
    Ok(SpotifyAlbumDetail { album, tracks })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_matches_rfc7636_vector() {
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn callback_query_parsing_supports_errors_and_plus_decoding() {
        let (code, state, error) = parse_callback("code=AQD%2B123&state=abc");
        assert_eq!(code.as_deref(), Some("AQD+123"));
        assert_eq!(state.as_deref(), Some("abc"));
        assert!(error.is_none());

        let (_, _, error) = parse_callback("error=access_denied&state=xyz");
        assert_eq!(error.as_deref(), Some("access_denied"));
        assert_eq!(parse_callback(""), (None, None, None));
    }

    #[test]
    fn identifiers_and_client_ids_are_validated() {
        assert!(valid_client_id("0123456789abcdef0123456789abcdef"));
        assert!(!valid_client_id("short"));
        assert!(!valid_client_id("1234567890abcdef with space"));
        assert!(valid_id("4uLU6hMCjMI75M1A2tKUQC"));
        assert!(!valid_id("../../me"));
        assert!(!valid_id(""));
        assert!(valid_range("short_term"));
        assert!(!valid_range("forever"));
    }

    #[test]
    fn track_mapping_extracts_metadata_cover_and_preview() {
        let value: Value = serde_json::from_str(
            r##"{
                "type":"track","id":"4uLU6hMCjMI75M1A2tKUQC","name":"Never Gonna Give You Up",
                "duration_ms":213573,"track_number":1,"is_local":false,
                "preview_url":"https://p.scdn.co/mp3-preview/abc",
                "external_urls":{"spotify":"https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC"},
                "artists":[{"name":"Rick Astley"}],
                "album":{"name":"Whenever You Need Somebody","release_date":"1987-11-12",
                    "artists":[{"name":"Rick Astley"}],
                    "images":[{"url":"https://i.scdn.co/image/small","width":64},{"url":"https://i.scdn.co/image/big","width":640},{"url":"http://insecure/x","width":2000}]}
            }"##,
        )
        .unwrap();
        let track = track_from_json(&value, 1000).unwrap();
        assert_eq!(track.id, "spotify:4uLU6hMCjMI75M1A2tKUQC");
        assert_eq!(track.provider, "spotify");
        assert_eq!(track.title, "Never Gonna Give You Up");
        assert_eq!(track.artist, "Rick Astley");
        assert_eq!(track.album, "Whenever You Need Somebody");
        assert_eq!(track.album_artist, "Rick Astley");
        assert_eq!(track.year, Some(1987));
        assert_eq!(track.duration_ms, 213573);
        assert_eq!(track.cover_url.as_deref(), Some("https://i.scdn.co/image/big"));
        assert_eq!(track.preview_url.as_deref(), Some("https://p.scdn.co/mp3-preview/abc"));
        assert_eq!(track.source_url.as_deref(), Some("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC"));
        assert_eq!(track.format.as_deref(), Some("Spotify"));
    }

    #[test]
    fn track_mapping_skips_local_and_episode_items_and_handles_missing_preview() {
        let mut value: Value = serde_json::from_str(
            r#"{"type":"track","id":"abc123","name":"Song","artists":[{"name":"A"},{"name":"B"}],"duration_ms":5000}"#,
        )
        .unwrap();
        let track = track_from_json(&value, 5).unwrap();
        assert!(track.preview_url.is_none());
        assert_eq!(track.artist, "A, B");
        assert_eq!(track.source_url.as_deref(), Some("https://open.spotify.com/track/abc123"));
        assert_eq!(track.added_at, 5);

        value["is_local"] = json!(true);
        assert!(track_from_json(&value, 5).is_none());
        value["is_local"] = json!(false);
        value["type"] = json!("episode");
        assert!(track_from_json(&value, 5).is_none());
        value["type"] = json!("track");
        value["preview_url"] = json!("http://insecure.test/preview.mp3");
        assert!(track_from_json(&value, 5).unwrap().preview_url.is_none());
        value["id"] = json!("../evil");
        assert!(track_from_json(&value, 5).is_none());
    }

    #[test]
    fn album_artist_playlist_mapping_tolerates_missing_fields() {
        let album = album_from_json(&json!({
            "id":"alb1","name":"Album","artists":[{"name":"X"}],"release_date":"2024-05-01",
            "total_tracks":9,"images":[{"url":"https://img/a.jpg","width":300}]
        }))
        .unwrap();
        assert_eq!(album.artists, "X");
        assert_eq!(album.cover_url.as_deref(), Some("https://img/a.jpg"));
        assert_eq!(album.total_tracks, 9);
        assert!(album_from_json(&json!({"id":"bad id","name":"x"})).is_none());

        let artist = artist_from_json(&json!({"id":"art1","name":"Y","genres":["pop","rock"],"images":[]})).unwrap();
        assert_eq!(artist.genres, vec!["pop".to_string(), "rock".to_string()]);
        assert!(artist.image_url.is_none());

        // Старое поле tracks.total и новое items.total поддерживаются одинаково.
        let old = playlist_from_json(&json!({"id":"p1","name":"P","owner":{"display_name":"Me"},"tracks":{"total":12}})).unwrap();
        assert_eq!(old.track_count, 12);
        assert_eq!(old.owner, "Me");
        let new = playlist_from_json(&json!({"id":"p2","name":"P2","items":{"total":3}})).unwrap();
        assert_eq!(new.track_count, 3);
        assert_eq!(new.owner, "Spotify");
    }

    #[test]
    fn album_track_gets_album_context_and_status_without_session_is_disconnected() {
        let album = json!({
            "id":"alb1","name":"Album","artists":[{"name":"X"}],"images":[{"url":"https://img/a.jpg","width":300}],
            "release_date":"2020-01-01"
        });
        let item = json!({"id":"trk1","name":"Track","artists":[{"name":"X"}],"duration_ms":1234,"track_number":2});
        let merged = full_track_with_album(&item, &album);
        let track = track_from_json(&merged, 9).unwrap();
        assert_eq!(track.album, "Album");
        assert_eq!(track.cover_url.as_deref(), Some("https://img/a.jpg"));
        assert_eq!(track.year, Some(2020));
        assert_eq!(track.track_no, Some(2));

        let empty_dir = std::env::temp_dir().join(format!("sphera-spotify-status-{}", std::process::id()));
        fs::create_dir_all(&empty_dir).unwrap();
        let status = status(&empty_dir);
        assert!(!status.connected);
        assert!(status.client_id.is_none());
        let _ = fs::remove_dir_all(&empty_dir);
    }

    #[test]
    fn search_totals_are_extracted_for_every_requested_type() {
        let value = json!({
            "tracks": {"total": 1234, "items": []},
            "artists": {"total": 57, "items": []},
            "albums": {"total": 89, "items": []},
            "playlists": {"total": 12, "items": []}
        });
        let totals = search_totals_from_json(&value);
        assert_eq!(totals.tracks, 1234);
        assert_eq!(totals.artists, 57);
        assert_eq!(totals.albums, 89);
        assert_eq!(totals.playlists, 12);

        // Если запрошен только один тип, остальные отсутствуют и равны нулю.
        let partial = search_totals_from_json(&json!({"tracks": {"total": 5, "items": []}}));
        assert_eq!(partial.tracks, 5);
        assert_eq!(partial.artists, 0);
        assert_eq!(partial.albums, 0);
        assert_eq!(partial.playlists, 0);
    }

    #[test]
    fn search_validates_query_and_types_before_network() {
        let dir = std::env::temp_dir();
        assert!(search(&dir, "   ", "track", 0).unwrap_err().contains("запрос"));
        assert!(search(&dir, "music", "episode,show", 0).unwrap_err().contains("тип"));
        assert_eq!(SEARCH_PAGE_SIZE, 10);
        assert_eq!(SEARCH_MAX_OFFSET, 1000);
    }

    #[test]
    fn playlist_pages_map_both_item_shapes_and_skip_broken_entries() {
        let now = 77_000;
        let page = json!({
            "items": [
                {"item": {"type": "track", "id": "t1", "name": "One", "artists": [{"name": "A"}], "duration_ms": 1000}},
                {"track": {"type": "track", "id": "t2", "name": "Two", "artists": [{"name": "B"}], "duration_ms": 2000}},
                {"item": null},
                {"item": {"type": "episode", "id": "e1", "name": "Podcast"}},
                {"track": {"type": "track", "id": "bad id", "name": "Broken"}}
            ],
            "next": "https://api.spotify.com/v1/playlists/p/items?offset=50"
        });
        let tracks = playlist_tracks_from_page(&page, now);
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].id, "spotify:t1");
        assert_eq!(tracks[1].title, "Two");
        assert_eq!(tracks[0].added_at, now);
        assert!(playlist_tracks_from_page(&json!({"items": []}), now).is_empty());
        assert!(playlist_tracks_from_page(&json!({}), now).is_empty());
    }

    #[test]
    fn playlist_restriction_detection_ignores_auth_and_rate_limit_errors() {
        assert!(playlist_items_restricted(&api_error(403, "", "/playlists/p/items")));
        assert!(playlist_items_restricted(&api_error(404, "", "/playlists/p/items")));
        assert!(playlist_items_restricted(&api_error(400, "", "/playlists/p/items")));
        assert!(!playlist_items_restricted(&api_error(401, "", "/playlists/p/items")));
        assert!(!playlist_items_restricted(&api_error(429, "", "/playlists/p/items")));
        assert!(!playlist_items_restricted("Нет связи с Spotify API: timeout"));
        assert_eq!(PLAYLIST_ITEMS_LIMIT, 1000);
        assert_eq!(ALBUM_TRACKS_LIMIT, 500);
        assert_eq!(ARTIST_ALBUMS_LIMIT % ARTIST_ALBUMS_PAGE_SIZE, 0);
        assert!(ARTIST_ALBUMS_PAGE_SIZE <= 10, "Spotify не принимает limit больше 10");
    }

    #[test]
    fn album_pages_merge_without_duplicates_and_report_next_page() {
        let mut albums = Vec::new();
        let page1 = json!({
            "items": [
                {"id": "a1", "name": "First", "artists": [{"name": "X"}], "total_tracks": 3},
                {"id": "a2", "name": "Second", "artists": [{"name": "X"}], "total_tracks": 4}
            ],
            "next": "https://api.spotify.com/v1/artists/x/albums?offset=10&limit=10"
        });
        assert!(append_albums_page(&mut albums, &page1));
        assert_eq!(albums.len(), 2);
        // Вторая страница повторяет a2 и содержит битую запись — дубль и мусор отбрасываются.
        let page2 = json!({
            "items": [
                {"id": "a2", "name": "Second", "artists": [{"name": "X"}]},
                {"id": "bad id", "name": "Broken"},
                {"name": "No id"},
                {"id": "a3", "name": "Third", "artists": [{"name": "X"}], "total_tracks": 5}
            ],
            "next": null
        });
        assert!(!append_albums_page(&mut albums, &page2));
        assert_eq!(albums.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), vec!["a1", "a2", "a3"]);
        // Пустая страница и страница без items не зацикливают загрузку.
        assert!(!append_albums_page(&mut albums, &json!({"items": [], "next": "x"})));
        assert!(!append_albums_page(&mut albums, &json!({})));
        assert_eq!(albums.len(), 3);
    }

    #[test]
    fn api_errors_are_human_readable() {
        assert!(api_error(401, "", "/me").contains("истекла"));
        assert!(api_error(404, "", "/playlists/abc/items").contains("плейлист"));
        assert!(api_error(404, "", "/tracks/abc").contains("не нашёл"));
        assert!(api_error(429, "", "/search").contains("Слишком много"));
        assert!(api_error(500, r#"{"error":{"message":"boom"}}"#, "/me").contains("boom"));
    }
}
