use crate::util::sha256_hex;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

/// Локальный HTTP-сервер только на 127.0.0.1.
/// Отдаёт аудиофайлы из библиотеки с поддержкой Range и CORS (нужно для Web Audio),
/// а также обложки. Наружу файлы не публикуются: доступ только по токенам,
/// которые выдаются для треков, уже добавленных в библиотеку.
pub struct MediaState {
    port: u16,
    audio: Mutex<HashMap<String, PathBuf>>,
    videos: Mutex<HashMap<String, PathBuf>>,
    covers: Mutex<HashMap<String, PathBuf>>,
    assets_dir: PathBuf,
}

impl MediaState {
    pub fn start(assets_dir: PathBuf) -> Result<Arc<Self>, String> {
        let server = Server::http("127.0.0.1:0").map_err(|e| format!("Не удалось запустить медиа-сервер: {e}"))?;
        let port = server
            .server_addr()
            .to_ip()
            .map(|addr| addr.port())
            .ok_or_else(|| "Не удалось определить порт медиа-сервера".to_string())?;

        let state = Arc::new(MediaState {
            port,
            audio: Mutex::new(HashMap::new()),
            videos: Mutex::new(HashMap::new()),
            covers: Mutex::new(HashMap::new()),
            assets_dir,
        });

        let thread_state = Arc::clone(&state);
        thread::Builder::new()
            .name("sphera-media".to_string())
            .spawn(move || {
                for request in server.incoming_requests() {
                    handle_request(&thread_state, request);
                }
            })
            .map_err(|e| format!("Не удалось запустить поток медиа-сервера: {e}"))?;

        Ok(state)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    fn token(id: &str) -> String {
        sha256_hex(id.as_bytes())[..24].to_string()
    }

    pub fn audio_url(&self, track_id: &str, path: &Path) -> String {
        let token = Self::token(track_id);
        if let Ok(mut map) = self.audio.lock() {
            map.insert(token.clone(), path.to_path_buf());
        }
        format!("http://127.0.0.1:{}/audio/{}", self.port, token)
    }

    pub fn cover_url(&self, track_id: &str, path: &Path) -> String {
        let token = Self::token(track_id);
        if let Ok(mut map) = self.covers.lock() {
            map.insert(token.clone(), path.to_path_buf());
        }
        format!("http://127.0.0.1:{}/cover/{}", self.port, token)
    }

    /// Выдаёт временный адрес локального видеоряда (например, клипа рядом с аудиофайлом).
    pub fn video_url(&self, track_id: &str, path: &Path) -> String {
        let token = Self::token(&format!("{track_id}:video"));
        if let Ok(mut map) = self.videos.lock() {
            map.insert(token.clone(), path.to_path_buf());
        }
        format!("http://127.0.0.1:{}/video/{}", self.port, token)
    }
}

/// Расширения видео, которые можно использовать как видеоряд песни.
const LOCAL_VIDEO_EXTENSIONS: &[&str] = &["mp4", "webm", "m4v", "mov", "ogv"];

/// Ищет видеофайл с тем же именем, что и аудиофайл, в той же папке:
/// `song.mp3` → `song.mp4` (также WebM, M4V, MOV, OGV; регистр расширения не важен).
pub fn find_sidecar_video(audio_path: &Path) -> Option<PathBuf> {
    let parent = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_str()?;
    if stem.is_empty() {
        return None;
    }
    for ext in LOCAL_VIDEO_EXTENSIONS {
        let candidate = parent.join(format!("{stem}.{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    // На Windows имена файлов регистронезависимы, поэтому дополнительно сверяем без учёта регистра.
    let entries = fs::read_dir(parent).ok()?;
    let wanted_stem = stem.to_lowercase();
    let mut matches: Vec<(usize, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if file_stem.to_lowercase() != wanted_stem {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        if let Some(rank) = LOCAL_VIDEO_EXTENSIONS.iter().position(|candidate| *candidate == ext) {
            matches.push((rank, path));
        }
    }
    matches.sort_by_key(|(rank, _)| *rank);
    matches.into_iter().next().map(|(_, path)| path)
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("корректный ASCII-заголовок")
}

fn cors_headers() -> Vec<Header> {
    vec![
        header("Access-Control-Allow-Origin", "*"),
        header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS"),
        header("Access-Control-Allow-Headers", "Range, Content-Type"),
        header(
            "Access-Control-Expose-Headers",
            "Content-Length, Content-Range, Accept-Ranges, Content-Type",
        ),
    ]
}

fn with_cors<R: Read>(mut response: Response<R>) -> Response<R> {
    for h in cors_headers() {
        response.add_header(h);
    }
    response
}

fn text_response(status: u16, text: &'static str) -> Response<io::Cursor<Vec<u8>>> {
    with_cors(Response::from_string(text).with_status_code(StatusCode(status)))
}

fn content_type_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("ogg") | Some("oga") | Some("opus") => "audio/ogg",
        Some("m4a") | Some("aac") => "audio/mp4",
        Some("wav") => "audio/wav",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("ogv") => "video/ogg",
        _ => "application/octet-stream",
    }
}

/// Имя файла темы: только латиница, цифры, дефис, подчёркивание и точка,
/// без ведущей точки и перехода по каталогам.
fn safe_asset_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.starts_with('.')
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn header_value<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map(|h| h.value.as_str())
}

enum ByteRange {
    Full,
    Partial(u64, u64),
    Unsatisfiable,
}

fn parse_range(value: Option<&str>, len: u64) -> ByteRange {
    let Some(raw) = value else {
        return ByteRange::Full;
    };
    let Some(spec) = raw.trim().strip_prefix("bytes=") else {
        return ByteRange::Full;
    };
    // Множественные диапазоны не поддерживаем — отдаём первый.
    let Some(first) = spec.split(',').next().map(str::trim) else {
        return ByteRange::Unsatisfiable;
    };
    let Some((start_part, end_part)) = first.split_once('-') else {
        return ByteRange::Unsatisfiable;
    };
    if len == 0 {
        return ByteRange::Unsatisfiable;
    }
    if start_part.is_empty() {
        // Суффиксный диапазон: последние N байт.
        let Ok(suffix) = end_part.parse::<u64>() else {
            return ByteRange::Unsatisfiable;
        };
        if suffix == 0 {
            return ByteRange::Unsatisfiable;
        }
        let start = len.saturating_sub(suffix);
        return ByteRange::Partial(start, len - 1);
    }
    let Ok(start) = start_part.parse::<u64>() else {
        return ByteRange::Unsatisfiable;
    };
    if start >= len {
        return ByteRange::Unsatisfiable;
    }
    let end = if end_part.is_empty() {
        len - 1
    } else {
        match end_part.parse::<u64>() {
            Ok(value) => value.min(len - 1),
            Err(_) => return ByteRange::Unsatisfiable,
        }
    };
    if end < start {
        return ByteRange::Unsatisfiable;
    }
    ByteRange::Partial(start, end)
}

fn handle_request(state: &MediaState, request: Request) {
    let method = request.method().clone();
    let path = request.url().split('?').next().unwrap_or("").to_string();

    if method == Method::Options {
        let _ = request.respond(with_cors(Response::empty(StatusCode(204))));
        return;
    }
    if method != Method::Get && method != Method::Head {
        let mut response = text_response(405, "Method Not Allowed");
        response.add_header(header("Allow", "GET, HEAD, OPTIONS"));
        let _ = request.respond(response);
        return;
    }

    if path == "/health" {
        let _ = request.respond(text_response(200, "ok"));
        return;
    }

    if let Some(token) = path.strip_prefix("/cover/") {
        let file = state.covers.lock().ok().and_then(|map| map.get(token).cloned());
        let Some(file) = file else {
            let _ = request.respond(text_response(404, "Cover not found"));
            return;
        };
        match fs::read(&file) {
            Ok(bytes) => {
                let len = bytes.len();
                let content_type = content_type_for(&file);
                if method == Method::Head {
                    let headers = vec![
                        header("Content-Type", content_type),
                        header("Cache-Control", "no-cache"),
                    ];
                    let response = Response::new(StatusCode(200), headers, io::empty(), Some(len), None);
                    let _ = request.respond(with_cors(response));
                } else {
                    let response = Response::from_data(bytes)
                        .with_header(header("Content-Type", content_type))
                        .with_header(header("Cache-Control", "no-cache"));
                    let _ = request.respond(with_cors(response));
                }
            }
            Err(_) => {
                let _ = request.respond(text_response(404, "Cover not found"));
            }
        }
        return;
    }

    if let Some(name) = path.strip_prefix("/asset/") {
        if !safe_asset_name(name) {
            let _ = request.respond(text_response(404, "Asset not found"));
            return;
        }
        let file_path = state.assets_dir.join(name);
        if !file_path.is_file() {
            let _ = request.respond(text_response(404, "Asset not found"));
            return;
        }
        // Имя файла содержит хеш содержимого, поэтому ответ можно кэшировать надолго.
        serve_file(request, &file_path, Some("public, max-age=31536000, immutable"));
        return;
    }

    if let Some(token) = path.strip_prefix("/audio/") {
        let file_path = state.audio.lock().ok().and_then(|map| map.get(token).cloned());
        let Some(file_path) = file_path else {
            let _ = request.respond(text_response(404, "Track not found"));
            return;
        };
        serve_file(request, &file_path, None);
        return;
    }

    if let Some(token) = path.strip_prefix("/video/") {
        let file_path = state.videos.lock().ok().and_then(|map| map.get(token).cloned());
        let Some(file_path) = file_path else {
            let _ = request.respond(text_response(404, "Video not found"));
            return;
        };
        serve_file(request, &file_path, None);
        return;
    }

    let _ = request.respond(text_response(404, "Not found"));
}

/// Отдаёт файл с поддержкой HEAD и Range (нужно для перемотки видео и аудио).
fn serve_file(request: Request, file_path: &Path, cache_control: Option<&str>) {
    let method = request.method().clone();
    let metadata = match fs::metadata(file_path) {
        Ok(meta) => meta,
        Err(_) => {
            let _ = request.respond(text_response(404, "File not found"));
            return;
        }
    };
    let len = metadata.len();
    let content_type = content_type_for(file_path);

    if method == Method::Head {
        let mut headers = vec![
            header("Content-Type", content_type),
            header("Accept-Ranges", "bytes"),
        ];
        if let Some(cache) = cache_control {
            headers.push(header("Cache-Control", cache));
        }
        let response = Response::new(StatusCode(200), headers, io::empty(), Some(len as usize), None);
        let _ = request.respond(with_cors(response));
        return;
    }

    match parse_range(header_value(&request, "Range"), len) {
        ByteRange::Full => match File::open(file_path) {
            Ok(file) => {
                let mut headers = vec![
                    header("Content-Type", content_type),
                    header("Accept-Ranges", "bytes"),
                ];
                if let Some(cache) = cache_control {
                    headers.push(header("Cache-Control", cache));
                }
                let response = Response::new(StatusCode(200), headers, file, Some(len as usize), None);
                let _ = request.respond(with_cors(response));
            }
            Err(_) => {
                let _ = request.respond(text_response(404, "File not found"));
            }
        },
        ByteRange::Partial(start, end) => {
            let length = end - start + 1;
            match File::open(file_path) {
                Ok(mut file) => {
                    if file.seek(SeekFrom::Start(start)).is_err() {
                        let _ = request.respond(text_response(500, "Seek failed"));
                        return;
                    }
                    let reader = file.take(length);
                    let mut headers = vec![
                        header("Content-Type", content_type),
                        header("Accept-Ranges", "bytes"),
                        header("Content-Range", &format!("bytes {}-{}/{}", start, end, len)),
                    ];
                    if let Some(cache) = cache_control {
                        headers.push(header("Cache-Control", cache));
                    }
                    let response = Response::new(StatusCode(206), headers, reader, Some(length as usize), None);
                    let _ = request.respond(with_cors(response));
                }
                Err(_) => {
                    let _ = request.respond(text_response(404, "File not found"));
                }
            }
        }
        ByteRange::Unsatisfiable => {
            let headers = vec![header("Content-Range", &format!("bytes */{}", len))];
            let response = Response::new(StatusCode(416), headers, io::empty(), Some(0), None);
            let _ = request.respond(with_cors(response));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asset_names_are_confined_to_simple_file_names() {
        assert!(safe_asset_name("a1b2c3d4e5f6.mp4"));
        assert!(safe_asset_name("wallpaper_01.webm"));
        assert!(!safe_asset_name("../secret.txt"));
        assert!(!safe_asset_name("..\\secret.txt"));
        assert!(!safe_asset_name("sub/dir.png"));
        assert!(!safe_asset_name(".hidden"));
        assert!(!safe_asset_name("имя.png"));
        assert!(!safe_asset_name(""));
        assert!(!safe_asset_name("a..b.png"));
    }

    #[test]
    fn content_types_cover_wallpaper_media() {
        assert_eq!(content_type_for(Path::new("x.gif")), "image/gif");
        assert_eq!(content_type_for(Path::new("x.AVIF")), "image/avif");
        assert_eq!(content_type_for(Path::new("x.mp4")), "video/mp4");
        assert_eq!(content_type_for(Path::new("x.webm")), "video/webm");
        assert_eq!(content_type_for(Path::new("x.mp3")), "audio/mpeg");
    }

    #[test]
    fn sidecar_video_is_found_next_to_audio_and_prefers_mp4() {
        let dir = std::env::temp_dir().join(format!("sphera-sidecar-video-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let audio = dir.join("Song.mp3");
        fs::write(&audio, b"audio").unwrap();
        assert_eq!(find_sidecar_video(&audio), None);

        let webm = dir.join("Song.webm");
        fs::write(&webm, b"video").unwrap();
        assert_eq!(find_sidecar_video(&audio).as_deref(), Some(webm.as_path()));

        let mp4 = dir.join("Song.mp4");
        fs::write(&mp4, b"video").unwrap();
        assert_eq!(find_sidecar_video(&audio).as_deref(), Some(mp4.as_path()));

        // Другой регистр имени файла тоже подходит.
        let other_audio = dir.join("Clip.flac");
        fs::write(&other_audio, b"audio").unwrap();
        let upper = dir.join("Clip.MP4");
        fs::write(&upper, b"video").unwrap();
        assert!(find_sidecar_video(&other_audio).is_some());

        let _ = fs::remove_dir_all(&dir);
    }
}
