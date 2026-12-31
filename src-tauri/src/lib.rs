mod db;
mod library;
mod lyrics;
mod media;
mod models;
mod online;
mod spotify;
mod system;
mod util;

use models::{
    AppInfo, Folder, HistoryEntry, HotkeyBinding, ImportedAsset, LyricsResult, MiniModeState, MiniPlayerState,
    NowPlayingInfo, OfflineDownloadResult, OfflineImportReport, Playlist, RemoveLocalTrackResult, ScanReport,
    ScannedTrack, SpotifyAlbumDetail, SpotifyArtistDetail, SpotifyPlaylist, SpotifyPlaylistDetail,
    SpotifySearchResult, SpotifyStatus, StreamInfo, Track,
};
use media::MediaState;
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager, PhysicalSize, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    pub db: Mutex<Connection>,
    pub media: Arc<MediaState>,
    pub ytdlp: PathBuf,
    pub data_dir: PathBuf,
    pub covers_dir: PathBuf,
    pub theme_dir: PathBuf,
    /// Папка загруженных пользователем песен офлайн-библиотеки (копии файлов).
    pub offline_dir: PathBuf,
    pub close_to_tray: AtomicBool,
    pub quitting: AtomicBool,
    pub mini_mode: AtomicBool,
    pub mini_restore: Mutex<Option<PhysicalSize<u32>>>,
    pub game_watch: Mutex<Vec<String>>,
    #[cfg(windows)]
    pub smtc: Mutex<Option<souvlaki::MediaControls>>,
}

fn lock_err<T>(_: T) -> String {
    "Внутренняя ошибка: ресурс временно недоступен.".to_string()
}

fn db_err(error: impl std::fmt::Display) -> String {
    format!("Ошибка базы данных: {error}")
}

fn resolve_ytdlp(app: &AppHandle) -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(path) = app.path().resolve("yt-dlp.exe", BaseDirectory::Resource) {
        candidates.push(path);
    }
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("yt-dlp.exe"));
        candidates.push(resource_dir.join("resources").join("yt-dlp.exe"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("yt-dlp.exe"));
            candidates.push(dir.join("resources").join("yt-dlp.exe"));
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join("yt-dlp.exe"));
    for candidate in &candidates {
        if candidate.is_file() {
            return candidate.clone();
        }
    }
    candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| PathBuf::from("yt-dlp.exe"))
}

fn ensure_track(conn: &Connection, track: &Track) -> Result<(), String> {
    match track.provider.as_str() {
        "local" => {
            if db::find_track(conn, &track.id).map_err(db_err)?.is_none() {
                return Err("Локальный трек не найден в библиотеке. Обновите библиотеку.".to_string());
            }
            Ok(())
        }
        "youtube" => {
            if track
                .source_url
                .as_deref()
                .map(|url| url.trim().is_empty())
                .unwrap_or(true)
            {
                return Err("У онлайн-трека нет ссылки на источник.".to_string());
            }
            db::upsert_remote_track(conn, track).map_err(db_err)?;
            Ok(())
        }
        "spotify" => {
            let valid = track
                .source_url
                .as_deref()
                .map(|url| url.starts_with("https://open.spotify.com/"))
                .unwrap_or(false);
            if !valid {
                return Err("У трека Spotify нет корректной ссылки на источник.".to_string());
            }
            db::upsert_remote_track(conn, track).map_err(db_err)?;
            Ok(())
        }
        _ => Err("Неизвестный источник трека.".to_string()),
    }
}

// ---------------------------------------------------------------------------
// Библиотека
// ---------------------------------------------------------------------------

#[tauri::command]
fn list_folders(state: State<'_, AppState>) -> Result<Vec<Folder>, String> {
    let conn = state.db.lock().map_err(lock_err)?;
    let folders = db::list_folder_paths(&conn).map_err(db_err)?;
    let local_paths: Vec<String> = db::local_track_paths(&conn)
        .map_err(db_err)?
        .into_iter()
        .map(|(_, path)| path)
        .collect();
    Ok(folders
        .into_iter()
        .map(|(path, added_at)| Folder {
            track_count: local_paths
                .iter()
                .filter(|track_path| util::path_starts_with(track_path, &path))
                .count() as i64,
            path,
            added_at,
        })
        .collect())
}

#[tauri::command]
fn list_tracks(state: State<'_, AppState>) -> Result<Vec<Track>, String> {
    let conn = state.db.lock().map_err(lock_err)?;
    let tracks = db::local_tracks(&conn).map_err(db_err)?;
    Ok(tracks
        .into_iter()
        .map(|track| track.into_track(&state.media))
        .collect())
}

#[tauri::command]
async fn add_folder(app: AppHandle, path: String) -> Result<ScanReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (display, canonical) = util::normalize_folder(&path)?;
        let state = app.state::<AppState>();
        let mut conn = state.db.lock().map_err(lock_err)?;
        db::add_folder(&conn, &display).map_err(db_err)?;
        library::scan_folder(&mut conn, &display, &canonical, &state.covers_dir)
    })
    .await
    .map_err(|e| format!("Сканирование прервано: {e}"))?
}

#[tauri::command]
async fn rescan_library(app: AppHandle) -> Result<ScanReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut conn = state.db.lock().map_err(lock_err)?;
        let folders = db::list_folder_paths(&conn).map_err(db_err)?;
        let mut total = ScanReport::default();
        for (folder_display, _) in folders {
            let folder_path = PathBuf::from(&folder_display);
            let canonical = match fs::canonicalize(&folder_path) {
                Ok(path) => path,
                Err(_) => continue,
            };
            if let Ok(report) = library::scan_folder(&mut conn, &folder_display, &canonical, &state.covers_dir) {
                total.merge(report);
            }
        }
        Ok(total)
    })
    .await
    .map_err(|e| format!("Сканирование прервано: {e}"))?
}

#[tauri::command]
async fn remove_folder(app: AppHandle, path: String) -> Result<i64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut conn = state.db.lock().map_err(lock_err)?;
        let local = db::local_track_paths(&conn).map_err(db_err)?;
        let ids: Vec<String> = local
            .into_iter()
            .filter(|(_, track_path)| util::path_starts_with(track_path, &path))
            .map(|(id, _)| id)
            .collect();
        let removed = ids.len() as i64;
        db::delete_tracks(&mut conn, &ids).map_err(db_err)?;
        db::remove_folder_record(&conn, &path).map_err(db_err)?;
        Ok(removed)
    })
    .await
    .map_err(|e| format!("Не удалось удалить папку: {e}"))?
}

// ---------------------------------------------------------------------------
// Офлайн-библиотека: загрузка своих файлов, хранение копий и удаление
// ---------------------------------------------------------------------------

/// Переносит в прочитанный трек название, исполнителя, альбом и обложку из
/// онлайн-метаданных. Для скачанного ролика YouTube имя файла — служебное (`audio.m4a`),
/// поэтому теги из него не подходят; для трека из Spotify метаданные берутся из Spotify,
/// а файл — из найденной публичной версии на YouTube.
fn apply_online_metadata(scanned: &mut ScannedTrack, metadata: &Track) {
    if !metadata.title.trim().is_empty() {
        scanned.title = metadata.title.trim().to_string();
    }
    if !metadata.artist.trim().is_empty() {
        scanned.artist = metadata.artist.trim().to_string();
    }
    if !metadata.album.trim().is_empty() {
        scanned.album = metadata.album.trim().to_string();
    }
    if !metadata.album_artist.trim().is_empty() {
        scanned.album_artist = metadata.album_artist.trim().to_string();
    } else if !metadata.artist.trim().is_empty() {
        scanned.album_artist = metadata.artist.trim().to_string();
    }
    if !metadata.genre.trim().is_empty() {
        scanned.genre = metadata.genre.trim().to_string();
    }
    if scanned.duration_ms <= 0 && metadata.duration_ms > 0 {
        scanned.duration_ms = metadata.duration_ms;
    }
    if metadata.year.is_some() {
        scanned.year = metadata.year;
    }
    if metadata.track_no.is_some() {
        scanned.track_no = metadata.track_no;
    }
    if scanned.cover_bytes.is_none() {
        if let Some(url) = metadata.cover_url.as_deref() {
            if let Some((bytes, ext)) = online::fetch_cover(url) {
                scanned.cover_bytes = Some(bytes);
                scanned.cover_ext = Some(ext);
            }
        }
    }
}

/// Копирует один аудиофайл в `offline_dir` (адресация по SHA-256 содержимого),
/// читает теги и обложку и добавляет трек в базу. Исходный файл не изменяется.
/// `online` задаёт метаданные для файла, скачанного из онлайн-поиска.
fn import_offline_file_with_meta(state: &AppState, source: &Path, online: Option<&Track>) -> Result<bool, String> {
    let metadata = fs::metadata(source).map_err(|e| format!("файл недоступен: {e}"))?;
    if !metadata.is_file() {
        return Err("это не файл".to_string());
    }
    if metadata.len() == 0 {
        return Err("файл пустой".to_string());
    }
    if !library::is_supported_audio(source) {
        return Err("формат не поддерживается (нужны MP3, FLAC, OGG, OGA, Opus, M4A, AAC или WAV)".to_string());
    }
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let digest = util::sha256_file(source)?;
    let file_name = library::offline_file_name(&digest, &ext);
    let destination = state.offline_dir.join(&file_name);

    let mut copied = false;
    if !destination.is_file() {
        let tmp = state.offline_dir.join(format!("{file_name}.tmp"));
        let _ = fs::remove_file(&tmp);
        fs::copy(source, &tmp).map_err(|e| format!("не удалось скопировать файл: {e}"))?;
        if let Err(error) = fs::rename(&tmp, &destination) {
            let _ = fs::remove_file(&tmp);
            // На случай гонки или блокировки переименования пробуем обычное копирование.
            fs::copy(source, &destination).map_err(|e| format!("не удалось сохранить копию ({error}): {e}"))?;
        }
        copied = true;
    }

    let mut scanned = match library::read_track_at(source, &destination) {
        Ok(track) => track,
        Err(error) => {
            if copied {
                let _ = fs::remove_file(&destination);
            }
            return Err(format!("не удалось прочитать аудиофайл: {error}"));
        }
    };
    if let Some(meta) = online {
        apply_online_metadata(&mut scanned, meta);
    }
    let cover_file = match library::write_cover_file(&state.covers_dir, &scanned) {
        Ok(file) => file,
        Err(error) => {
            library::cleanup_cover_files(&state.covers_dir, &scanned.id);
            if copied {
                let _ = fs::remove_file(&destination);
            }
            return Err(error);
        }
    };

    let result = {
        let conn = state.db.lock().map_err(|_| "Не удалось получить доступ к базе данных.".to_string())?;
        db::upsert_local_track(&conn, &scanned, cover_file.as_deref())
    };
    match result {
        Ok(was_new) => Ok(was_new),
        Err(error) => {
            library::cleanup_cover_files(&state.covers_dir, &scanned.id);
            if copied {
                let _ = fs::remove_file(&destination);
            }
            Err(format!("не удалось добавить трек в библиотеку: {error}"))
        }
    }
}

fn import_offline_file(state: &AppState, source: &Path) -> Result<bool, String> {
    import_offline_file_with_meta(state, source, None)
}

/// Скачивает трек из онлайн-поиска в офлайн-библиотеку.
/// `track` — публичный ролик YouTube (для Spotify-трека интерфейс сначала находит его версию
/// на YouTube); `metadata` — исходные метаданные для названия, исполнителя, альбома и обложки
/// (для Spotify это данные Spotify, для YouTube — сам ролик).
#[tauri::command]
async fn download_offline_track(
    app: AppHandle,
    track: Track,
    metadata: Option<Track>,
) -> Result<OfflineDownloadResult, String> {
    if track.provider != "youtube" {
        return Err(
            "Скачивать в офлайн можно только треки YouTube; для Spotify сначала подбирается публичная версия на YouTube."
                .to_string(),
        );
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        fs::create_dir_all(&state.offline_dir)
            .map_err(|e| format!("Не удалось создать папку офлайн-библиотеки: {e}"))?;
        let tmp_dir = state
            .offline_dir
            .join(format!(".download-{}-{}", std::process::id(), crate::models::now_ms()));
        let meta = metadata.as_ref().unwrap_or(&track);
        let outcome = (|| -> Result<OfflineDownloadResult, String> {
            let audio = online::download_audio(&state.ytdlp, &track, &tmp_dir)?;
            let bytes = fs::metadata(&audio).map(|m| m.len()).unwrap_or(0);
            let added = import_offline_file_with_meta(&state, &audio, Some(meta))?;
            Ok(OfflineDownloadResult {
                added,
                title: meta.title.clone(),
                artist: meta.artist.clone(),
                bytes,
            })
        })();
        let _ = fs::remove_dir_all(&tmp_dir);
        outcome
    })
    .await
    .map_err(|e| format!("Скачивание прервано: {e}"))?
}

#[tauri::command]
async fn pick_audio_files(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("Выберите песни для офлайн-библиотеки")
            .add_filter("Аудиофайлы", library::SUPPORTED_EXTENSIONS)
            .blocking_pick_files();
        let Some(files) = picked else {
            return Ok(Vec::new());
        };
        let mut paths = Vec::new();
        for file in files {
            let path = file
                .into_path()
                .map_err(|e| format!("Не удалось прочитать выбранный путь: {e}"))?;
            paths.push(util::display_path(&path));
        }
        Ok(paths)
    })
    .await
    .map_err(|e| format!("Диалог выбора файлов прерван: {e}"))?
}

#[tauri::command]
async fn import_audio_files(app: AppHandle, paths: Vec<String>) -> Result<OfflineImportReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        fs::create_dir_all(&state.offline_dir)
            .map_err(|e| format!("Не удалось создать папку офлайн-библиотеки: {e}"))?;
        let mut report = OfflineImportReport::default();
        for raw in paths {
            let source = PathBuf::from(raw.trim());
            let display_name = source
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("файл")
                .to_string();
            match import_offline_file(&state, &source) {
                Ok(true) => report.added += 1,
                Ok(false) => report.existing += 1,
                Err(error) => {
                    report.skipped += 1;
                    if report.errors.len() < 8 {
                        report.errors.push(format!("{display_name}: {error}"));
                    }
                }
            }
        }
        Ok(report)
    })
    .await
    .map_err(|e| format!("Загрузка файлов прервана: {e}"))?
}

#[tauri::command]
fn remove_local_track(app: AppHandle, track_id: String) -> Result<RemoveLocalTrackResult, String> {
    let state = app.state::<AppState>();
    let stored = {
        let conn = state.db.lock().map_err(lock_err)?;
        db::find_track(&conn, &track_id)
            .map_err(db_err)?
            .ok_or_else(|| "Трек не найден в библиотеке.".to_string())?
    };
    if stored.provider != "local" {
        return Err("Удалять из офлайн-библиотеки можно только локальные треки.".to_string());
    }

    let mut deleted_file = false;
    if let Some(track_path) = stored.path.as_deref() {
        let path = Path::new(track_path);
        // Файлы, загруженные в офлайн-библиотеку, удаляем с диска; файлы из
        // добавленных пользователем папок не трогаем — убираем только запись.
        if path.is_file() && util::path_is_inside(&state.offline_dir, path) {
            fs::remove_file(path).map_err(|e| format!("Не удалось удалить файл «{}»: {e}", path.display()))?;
            deleted_file = true;
        }
    }
    {
        let mut conn = state.db.lock().map_err(lock_err)?;
        db::delete_tracks(&mut conn, &[track_id.clone()]).map_err(db_err)?;
    }
    library::cleanup_cover_files(&state.covers_dir, &track_id);
    Ok(RemoveLocalTrackResult { deleted_file })
}

// ---------------------------------------------------------------------------
// Избранное и история
// ---------------------------------------------------------------------------

#[tauri::command]
fn set_favorite(state: State<'_, AppState>, track: Track, favorite: bool) -> Result<(), String> {
    let conn = state.db.lock().map_err(lock_err)?;
    if favorite {
        ensure_track(&conn, &track)?;
    }
    db::set_favorite(&conn, &track.id, favorite).map_err(db_err)
}

#[tauri::command]
fn list_favorites(state: State<'_, AppState>) -> Result<Vec<Track>, String> {
    let conn = state.db.lock().map_err(lock_err)?;
    let tracks = db::list_favorites(&conn).map_err(db_err)?;
    Ok(tracks
        .into_iter()
        .map(|track| track.into_track(&state.media))
        .collect())
}

#[tauri::command]
fn add_history(state: State<'_, AppState>, track: Track) -> Result<(), String> {
    let conn = state.db.lock().map_err(lock_err)?;
    ensure_track(&conn, &track)?;
    db::add_history(&conn, &track.id, models::now_ms()).map_err(db_err)
}

#[tauri::command]
fn list_history(state: State<'_, AppState>, limit: Option<u32>) -> Result<Vec<HistoryEntry>, String> {
    let conn = state.db.lock().map_err(lock_err)?;
    db::history_entries(&conn, limit.unwrap_or(100).min(500) as i64, &state.media).map_err(db_err)
}

#[tauri::command]
fn clear_history(state: State<'_, AppState>) -> Result<(), String> {
    let conn = state.db.lock().map_err(lock_err)?;
    db::clear_history(&conn).map_err(db_err)
}

// ---------------------------------------------------------------------------
// Плейлисты
// ---------------------------------------------------------------------------

fn clean_playlist_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Название плейлиста не может быть пустым.".to_string());
    }
    if trimmed.chars().count() > 80 {
        return Err("Название плейлиста слишком длинное (максимум 80 символов).".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
fn list_playlists(state: State<'_, AppState>) -> Result<Vec<Playlist>, String> {
    let conn = state.db.lock().map_err(lock_err)?;
    db::list_playlists(&conn).map_err(db_err)
}

#[tauri::command]
fn create_playlist(state: State<'_, AppState>, name: String) -> Result<Playlist, String> {
    let name = clean_playlist_name(&name)?;
    let conn = state.db.lock().map_err(lock_err)?;
    db::create_playlist(&conn, &name).map_err(db_err)
}

#[tauri::command]
fn rename_playlist(state: State<'_, AppState>, playlist: String, name: String) -> Result<(), String> {
    let name = clean_playlist_name(&name)?;
    let conn = state.db.lock().map_err(lock_err)?;
    if db::get_playlist(&conn, &playlist).map_err(db_err)?.is_none() {
        return Err("Плейлист не найден.".to_string());
    }
    db::rename_playlist(&conn, &playlist, &name).map_err(db_err)
}

#[tauri::command]
fn delete_playlist(state: State<'_, AppState>, playlist: String) -> Result<(), String> {
    let mut conn = state.db.lock().map_err(lock_err)?;
    db::delete_playlist(&mut conn, &playlist).map_err(db_err)
}

#[tauri::command]
fn list_playlist_tracks(state: State<'_, AppState>, playlist: String) -> Result<Vec<Track>, String> {
    let conn = state.db.lock().map_err(lock_err)?;
    if db::get_playlist(&conn, &playlist).map_err(db_err)?.is_none() {
        return Err("Плейлист не найден.".to_string());
    }
    let tracks = db::playlist_tracks(&conn, &playlist).map_err(db_err)?;
    Ok(tracks
        .into_iter()
        .map(|track| track.into_track(&state.media))
        .collect())
}

#[tauri::command]
fn add_to_playlist(state: State<'_, AppState>, playlist: String, track: Track) -> Result<(), String> {
    let conn = state.db.lock().map_err(lock_err)?;
    if db::get_playlist(&conn, &playlist).map_err(db_err)?.is_none() {
        return Err("Плейлист не найден.".to_string());
    }
    ensure_track(&conn, &track)?;
    db::add_to_playlist(&conn, &playlist, &track.id).map_err(db_err)
}

#[tauri::command]
fn remove_from_playlist(state: State<'_, AppState>, playlist: String, track_id: String) -> Result<(), String> {
    let mut conn = state.db.lock().map_err(lock_err)?;
    db::remove_from_playlist(&mut conn, &playlist, &track_id).map_err(db_err)
}

#[tauri::command]
fn move_playlist_track(
    state: State<'_, AppState>,
    playlist: String,
    track_id: String,
    delta: i64,
) -> Result<(), String> {
    let mut conn = state.db.lock().map_err(lock_err)?;
    db::move_playlist_track(&mut conn, &playlist, &track_id, delta).map_err(db_err)
}

// ---------------------------------------------------------------------------
// Воспроизведение и онлайн-источники
// ---------------------------------------------------------------------------

#[tauri::command]
async fn resolve_stream(app: AppHandle, track: Track) -> Result<StreamInfo, String> {
    if track.provider == "local" {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(lock_err)?;
        let stored = db::find_track(&conn, &track.id)
            .map_err(db_err)?
            .ok_or_else(|| "Трек не найден в библиотеке.".to_string())?;
        let path = stored
            .path
            .ok_or_else(|| "У локального трека нет пути к файлу.".to_string())?;
        let file_path = PathBuf::from(&path);
        if !file_path.is_file() {
            return Err("Файл не найден на диске. Возможно, он был перемещён или удалён.".to_string());
        }
        let url = state.media.audio_url(&track.id, &file_path);
        return Ok(StreamInfo {
            url,
            kind: "direct".to_string(),
            provider: "local".to_string(),
        });
    }

    {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(lock_err)?;
        ensure_track(&conn, &track)?;
    }

    if track.provider == "spotify" {
        // Spotify не предоставляет полный аудиопоток сторонним приложениям.
        // Если API всё ещё отдаёт 30-секундное превью — играем его, иначе
        // просим интерфейс открыть трек в Spotify.
        let preview = track
            .preview_url
            .as_deref()
            .map(str::trim)
            .filter(|url| url.starts_with("https://") && !url.chars().any(|c| c.is_whitespace() || c.is_control()));
        if let Some(url) = preview {
            return Ok(StreamInfo {
                url: url.to_string(),
                kind: "preview".to_string(),
                provider: "spotify".to_string(),
            });
        }
        let fallback = track
            .source_url
            .clone()
            .filter(|url| url.starts_with("https://open.spotify.com/"))
            .unwrap_or_else(|| {
                format!(
                    "https://open.spotify.com/track/{}",
                    track.id.strip_prefix("spotify:").unwrap_or(&track.id)
                )
            });
        return Ok(StreamInfo {
            url: fallback,
            kind: "external".to_string(),
            provider: "spotify".to_string(),
        });
    }

    let ytdlp = app.state::<AppState>().ytdlp.clone();
    tauri::async_runtime::spawn_blocking(move || online::resolve(&ytdlp, &track))
        .await
        .map_err(|e| format!("Получение потока прервано: {e}"))?
}

#[tauri::command]
async fn online_search(app: AppHandle, query: String, source: String, limit: Option<u32>) -> Result<Vec<Track>, String> {
    let ytdlp = app.state::<AppState>().ytdlp.clone();
    let limit = limit.unwrap_or(8);
    tauri::async_runtime::spawn_blocking(move || online::search(&ytdlp, &query, &source, limit))
        .await
        .map_err(|e| format!("Поиск прерван: {e}"))?
}

/// Возвращает URL видеоряда для фона текущего трека:
/// — локальный трек: видеофайл с тем же именем рядом с аудио (`song.mp3` + `song.mp4`);
/// — YouTube (включая версию, найденную для трека Spotify): отдельный видеопоток до 720p.
/// Если видео нет или источник его не отдал, возвращает `None` — интерфейс оставит обои.
#[tauri::command]
async fn resolve_background_video(app: AppHandle, track: Track) -> Option<String> {
    if track.provider == "local" {
        let state = app.state::<AppState>();
        let audio_path = {
            let conn = state.db.lock().ok()?;
            let stored = db::find_track(&conn, &track.id).ok()??;
            stored.path?
        };
        let video_path = media::find_sidecar_video(Path::new(&audio_path))?;
        return Some(state.media.video_url(&track.id, &video_path));
    }
    if track.provider == "youtube" {
        let ytdlp = app.state::<AppState>().ytdlp.clone();
        let resolved = tauri::async_runtime::spawn_blocking(move || online::resolve_video(&ytdlp, &track)).await;
        return resolved.ok().and_then(Result::ok);
    }
    None
}

// ---------------------------------------------------------------------------
// Spotify: каталог, поиск, личные подборки
// ---------------------------------------------------------------------------

#[tauri::command]
fn spotify_status(state: State<'_, AppState>) -> SpotifyStatus {
    spotify::status(&state.data_dir)
}

#[tauri::command]
fn spotify_save_client_id(state: State<'_, AppState>, client_id: String) -> Result<SpotifyStatus, String> {
    spotify::save_client_id(&state.data_dir, &client_id)
}

#[tauri::command]
async fn spotify_login(app: AppHandle, client_id: Option<String>) -> Result<SpotifyStatus, String> {
    let data_dir = app.state::<AppState>().data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || spotify::login(&data_dir, client_id.as_deref()))
        .await
        .map_err(|e| format!("Вход в Spotify прерван: {e}"))?
}

#[tauri::command]
fn spotify_cancel_login() {
    spotify::cancel_login();
}

#[tauri::command]
fn spotify_logout(state: State<'_, AppState>) -> SpotifyStatus {
    spotify::logout(&state.data_dir);
    spotify::status(&state.data_dir)
}

async fn spotify_call<T, F>(app: AppHandle, job: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&Path) -> Result<T, String> + Send + 'static,
{
    let data_dir = app.state::<AppState>().data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || job(&data_dir))
        .await
        .map_err(|e| format!("Запрос к Spotify прерван: {e}"))?
}

#[tauri::command]
async fn spotify_search(
    app: AppHandle,
    query: String,
    types: Option<String>,
    offset: Option<u32>,
) -> Result<SpotifySearchResult, String> {
    let offset = offset.unwrap_or(0);
    spotify_call(app, move |dir| {
        spotify::search(
            dir,
            &query,
            types.as_deref().unwrap_or("track,artist,album,playlist"),
            offset,
        )
    })
    .await
}

#[tauri::command]
async fn spotify_top_tracks(app: AppHandle, range: String) -> Result<Vec<Track>, String> {
    spotify_call(app, move |dir| spotify::top_tracks(dir, &range)).await
}

#[tauri::command]
async fn spotify_saved_tracks(app: AppHandle) -> Result<Vec<Track>, String> {
    spotify_call(app, spotify::saved_tracks).await
}

#[tauri::command]
async fn spotify_recently_played(app: AppHandle) -> Result<Vec<Track>, String> {
    spotify_call(app, spotify::recently_played).await
}

#[tauri::command]
async fn spotify_playlists(app: AppHandle) -> Result<Vec<SpotifyPlaylist>, String> {
    spotify_call(app, spotify::playlists).await
}

#[tauri::command]
async fn spotify_playlist(app: AppHandle, playlist_id: String) -> Result<SpotifyPlaylistDetail, String> {
    spotify_call(app, move |dir| spotify::playlist_detail(dir, &playlist_id)).await
}

#[tauri::command]
async fn spotify_artist(app: AppHandle, artist_id: String) -> Result<SpotifyArtistDetail, String> {
    spotify_call(app, move |dir| spotify::artist_detail(dir, &artist_id)).await
}

#[tauri::command]
async fn spotify_album(app: AppHandle, album_id: String) -> Result<SpotifyAlbumDetail, String> {
    spotify_call(app, move |dir| spotify::album_detail(dir, &album_id)).await
}

/// Разрешённые адреса для открытия в системном браузере: только собственные
/// страницы Spotify (треки и служебные разделы). Произвольные URL запрещены.
const EXTERNAL_URL_ALLOWLIST: [&str; 4] = [
    "https://open.spotify.com/",
    "https://developer.spotify.com/",
    "https://accounts.spotify.com/",
    "https://www.spotify.com/",
];

/// Открывает страницу Spotify (трек, панель разработчика, вход, регистрация) в браузере.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let url = url.trim();
    let allowed = EXTERNAL_URL_ALLOWLIST.iter().any(|prefix| url.starts_with(prefix))
        && !url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '"' || c == '\'' || c == '\\');
    if !allowed {
        return Err("Внешнее открытие доступно только для ссылок Spotify.".to_string());
    }
    system::open_url(url)
}

// ---------------------------------------------------------------------------
// Тексты песен
// ---------------------------------------------------------------------------

#[tauri::command]
async fn fetch_lyrics(app: AppHandle, track: Track) -> Result<LyricsResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(lock_err)?;
        lyrics::fetch_lyrics(&conn, &track)
    })
    .await
    .map_err(|e| format!("Загрузка текста прервана: {e}"))?
}

// ---------------------------------------------------------------------------
// Системные функции
// ---------------------------------------------------------------------------

#[tauri::command]
fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    let ytdlp_version = online::ytdlp_version(&state.ytdlp);
    AppInfo {
        version: app.package_info().version.to_string(),
        ytdlp_available: state.ytdlp.is_file(),
        ytdlp_version,
        media_port: state.media.port(),
        data_dir: util::display_path(&state.data_dir),
    }
}

#[tauri::command]
fn set_hotkeys(app: AppHandle, bindings: Vec<HotkeyBinding>) -> Vec<String> {
    system::apply_hotkeys(&app, &bindings)
}

#[tauri::command]
fn set_game_watch(app: AppHandle, processes: Vec<String>) {
    system::set_game_watch(&app, processes);
}

#[tauri::command]
fn set_close_to_tray(state: State<'_, AppState>, enabled: bool) {
    state.close_to_tray.store(enabled, Ordering::SeqCst);
}

#[tauri::command]
fn set_mini_mode(app: AppHandle, enabled: bool) -> Result<MiniModeState, String> {
    system::set_mini_mode(&app, enabled)
}

#[tauri::command]
fn toggle_mini_player(app: AppHandle) -> Result<MiniPlayerState, String> {
    system::toggle_mini_player(&app)
}

#[tauri::command]
fn update_now_playing(app: AppHandle, info: NowPlayingInfo) -> Result<(), String> {
    system::update_now_playing(&app, &info)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);
    let metadata = fs::metadata(&path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    if metadata.len() > 512 * 1024 {
        return Err("Файл слишком большой (максимум 512 КБ).".to_string());
    }
    fs::read_to_string(&path).map_err(|e| format!("Не удалось прочитать файл: {e}"))
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    if contents.len() > 512 * 1024 {
        return Err("Тема слишком большая для сохранения.".to_string());
    }
    fs::write(PathBuf::from(path), contents).map_err(|e| format!("Не удалось сохранить файл: {e}"))
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Главное окно не найдено.".to_string())?;
    window.hide().map_err(|e| e.to_string())?;
    let _ = app.emit("window-hidden", ());
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PickedFolder {
    path: String,
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<PickedFolder>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = app
            .dialog()
            .file()
            .set_title("Выберите папку с музыкой")
            .blocking_pick_folder();
        let Some(folder) = folder else {
            return Ok(None);
        };
        let path = folder
            .into_path()
            .map_err(|e| format!("Не удалось преобразовать путь: {e}"))?;
        Ok(Some(PickedFolder {
            path: util::display_path(&path),
        }))
    })
    .await
    .map_err(|e| format!("Диалог выбора папки прерван: {e}"))?
}

// ---------------------------------------------------------------------------
// Обои и текстуры: импорт пользовательских файлов в папку данных
// ---------------------------------------------------------------------------

const THEME_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"];
const THEME_VIDEO_EXTS: &[&str] = &["mp4", "webm", "mov", "m4v", "ogv"];
const MAX_THEME_IMAGE_BYTES: u64 = 30 * 1024 * 1024;
const MAX_THEME_VIDEO_BYTES: u64 = 160 * 1024 * 1024;

/// Копирует файл обоев/текстуры в `theme_dir` под именем из хеша содержимого.
/// Одинаковые файлы не дублируются; исходный файл пользователя не изменяется.
fn copy_theme_asset(theme_dir: &Path, source: &Path, kind_hint: &str) -> Result<ImportedAsset, String> {
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let kind = if THEME_IMAGE_EXTS.contains(&ext.as_str()) {
        "image"
    } else if THEME_VIDEO_EXTS.contains(&ext.as_str()) {
        "video"
    } else {
        return Err(
            "Формат не поддерживается. Для изображений доступны PNG, JPG, WebP, GIF, AVIF и BMP, для видео — MP4, WebM, MOV, M4V и OGV."
                .to_string(),
        );
    };
    if (kind_hint == "image" || kind_hint == "video") && kind_hint != kind {
        return Err(if kind == "image" {
            "Выбран файл изображения, а ожидалось видео. Проверьте тип файла.".to_string()
        } else {
            "Выбран видеофайл, а ожидалось изображение. Проверьте тип файла.".to_string()
        });
    }
    let metadata = fs::metadata(source).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    if !metadata.is_file() {
        return Err("Выбранный путь не является файлом.".to_string());
    }
    if metadata.len() == 0 {
        return Err("Файл пустой.".to_string());
    }
    let limit = if kind == "video" {
        MAX_THEME_VIDEO_BYTES
    } else {
        MAX_THEME_IMAGE_BYTES
    };
    if metadata.len() > limit {
        return Err(format!(
            "Файл слишком большой: максимум {} МБ для этого типа.",
            limit / (1024 * 1024)
        ));
    }
    let display_name: String = source
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Файл")
        .chars()
        .take(80)
        .collect();
    fs::create_dir_all(theme_dir).map_err(|e| format!("Не удалось создать папку тем: {e}"))?;
    let digest = util::sha256_file(source)?;
    let filename = format!("{}.{}", &digest[..24], ext);
    let destination = theme_dir.join(&filename);
    if !destination.is_file() {
        let tmp = theme_dir.join(format!("{filename}.tmp"));
        fs::copy(source, &tmp).map_err(|e| format!("Не удалось скопировать файл: {e}"))?;
        if fs::rename(&tmp, &destination).is_err() {
            let _ = fs::remove_file(&tmp);
            fs::copy(source, &destination).map_err(|e| format!("Не удалось скопировать файл: {e}"))?;
        }
    }
    Ok(ImportedAsset {
        url: format!("asset://{filename}"),
        name: display_name,
        kind: kind.to_string(),
    })
}

#[tauri::command]
async fn pick_theme_asset(app: AppHandle, kind: String) -> Result<Option<ImportedAsset>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let builder = app
            .dialog()
            .file()
            .set_title(if kind == "video" {
                "Выберите видео для обоев"
            } else {
                "Выберите изображение или анимированный GIF"
            });
        let picked = if kind == "video" {
            builder.add_filter("Видео", THEME_VIDEO_EXTS).blocking_pick_file()
        } else {
            builder.add_filter("Изображения", THEME_IMAGE_EXTS).blocking_pick_file()
        };
        let Some(picked) = picked else {
            return Ok(None);
        };
        let path = picked
            .into_path()
            .map_err(|e| format!("Не удалось прочитать выбранный путь: {e}"))?;
        let theme_dir = app.state::<AppState>().theme_dir.clone();
        copy_theme_asset(&theme_dir, &path, &kind).map(Some)
    })
    .await
    .map_err(|e| format!("Диалог выбора файла прерван: {e}"))?
}

#[tauri::command]
async fn import_theme_asset(
    app: AppHandle,
    path: String,
    kind: Option<String>,
) -> Result<ImportedAsset, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let theme_dir = app.state::<AppState>().theme_dir.clone();
        copy_theme_asset(&theme_dir, Path::new(&path), kind.as_deref().unwrap_or("any"))
    })
    .await
    .map_err(|e| format!("Импорт файла прерван: {e}"))?
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Не удалось определить папку данных: {e}"))?;
            let covers_dir = data_dir.join("covers");
            let theme_dir = data_dir.join("theme");
            let offline_dir = data_dir.join("offline");
            fs::create_dir_all(&covers_dir)?;
            fs::create_dir_all(&theme_dir)?;
            fs::create_dir_all(&offline_dir)?;

            let conn = Connection::open(data_dir.join("sphera.db"))?;
            db::init(&conn)?;

            let media = MediaState::start(theme_dir.clone()).map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            let ytdlp = resolve_ytdlp(&handle);

            #[cfg(windows)]
            let smtc = Mutex::new(None);

            app.manage(AppState {
                db: Mutex::new(conn),
                media,
                ytdlp,
                data_dir,
                covers_dir,
                theme_dir,
                offline_dir,
                close_to_tray: AtomicBool::new(true),
                quitting: AtomicBool::new(false),
                mini_mode: AtomicBool::new(false),
                mini_restore: Mutex::new(None),
                game_watch: Mutex::new(Vec::new()),
                #[cfg(windows)]
                smtc,
            });

            system::setup_tray(&handle)?;
            let watcher_handle = handle.clone();
            std::thread::Builder::new()
                .name("sphera-game-watch".to_string())
                .spawn(move || system::game_watcher_loop(watcher_handle))?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let state = window.state::<AppState>();
                if state.close_to_tray.load(Ordering::SeqCst) && !state.quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.app_handle().emit("window-hidden", ());
                }
            }
            WindowEvent::Focused(true) => {
                let _ = window.app_handle().emit("window-shown", ());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            list_folders,
            list_tracks,
            add_folder,
            rescan_library,
            remove_folder,
            pick_audio_files,
            import_audio_files,
            download_offline_track,
            remove_local_track,
            set_favorite,
            list_favorites,
            add_history,
            list_history,
            clear_history,
            list_playlists,
            create_playlist,
            rename_playlist,
            delete_playlist,
            list_playlist_tracks,
            add_to_playlist,
            remove_from_playlist,
            move_playlist_track,
            resolve_stream,
            resolve_background_video,
            online_search,
            spotify_status,
            spotify_save_client_id,
            spotify_login,
            spotify_cancel_login,
            spotify_logout,
            spotify_search,
            spotify_top_tracks,
            spotify_saved_tracks,
            spotify_recently_played,
            spotify_playlists,
            spotify_playlist,
            spotify_artist,
            spotify_album,
            open_external,
            fetch_lyrics,
            app_info,
            set_hotkeys,
            set_game_watch,
            set_close_to_tray,
            set_mini_mode,
            toggle_mini_player,
            update_now_playing,
            read_text_file,
            write_text_file,
            hide_to_tray,
            pick_folder,
            pick_theme_asset,
            import_theme_asset,
        ])
        .run(tauri::generate_context!())
        .expect("Ошибка при запуске приложения «Michael CLIENT»");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scanned_track() -> ScannedTrack {
        ScannedTrack {
            id: "local:abc".into(),
            path: "C:\\data\\offline\\abc.m4a".into(),
            title: "audio".into(),
            artist: "Неизвестный исполнитель".into(),
            album: "Без альбома".into(),
            album_artist: "Неизвестный исполнитель".into(),
            genre: String::new(),
            duration_ms: 201_000,
            year: None,
            track_no: None,
            bitrate: Some(128),
            sample_rate: Some(44_100),
            format: "M4A".into(),
            cover_bytes: None,
            cover_ext: None,
        }
    }

    fn online_track() -> Track {
        Track {
            id: "spotify:1".into(),
            provider: "spotify".into(),
            title: "  Thunder  ".into(),
            artist: "Imagine Dragons".into(),
            album: "Evolve".into(),
            album_artist: "Imagine Dragons".into(),
            genre: "rock".into(),
            duration_ms: 207_000,
            year: Some(2017),
            track_no: Some(4),
            source_url: Some("https://open.spotify.com/track/1".into()),
            cover_url: None,
            preview_url: None,
            bitrate: None,
            format: None,
            added_at: 0,
        }
    }

    #[test]
    fn online_metadata_replaces_filename_tags_and_keeps_audio_properties() {
        let mut scanned = scanned_track();
        apply_online_metadata(&mut scanned, &online_track());
        assert_eq!(scanned.title, "Thunder");
        assert_eq!(scanned.artist, "Imagine Dragons");
        assert_eq!(scanned.album, "Evolve");
        assert_eq!(scanned.album_artist, "Imagine Dragons");
        assert_eq!(scanned.genre, "rock");
        assert_eq!(scanned.year, Some(2017));
        assert_eq!(scanned.track_no, Some(4));
        // Длительность и параметры файла остаются измеренными по самому аудио.
        assert_eq!(scanned.duration_ms, 201_000);
        assert_eq!(scanned.bitrate, Some(128));
        assert_eq!(scanned.id, "local:abc");
    }

    #[test]
    fn online_metadata_ignores_blank_fields_and_fills_only_missing_duration() {
        let mut scanned = scanned_track();
        scanned.duration_ms = 0;
        let mut meta = online_track();
        meta.title = "   ".into();
        meta.artist = String::new();
        meta.album = String::new();
        meta.album_artist = String::new();
        meta.genre = String::new();
        meta.year = None;
        meta.track_no = None;
        apply_online_metadata(&mut scanned, &meta);
        assert_eq!(scanned.title, "audio");
        assert_eq!(scanned.artist, "Неизвестный исполнитель");
        assert_eq!(scanned.album, "Без альбома");
        assert_eq!(scanned.album_artist, "Неизвестный исполнитель");
        assert_eq!(scanned.genre, "");
        assert_eq!(scanned.duration_ms, 207_000);

        let mut with_album_artist = scanned_track();
        let mut meta = online_track();
        meta.album_artist = "Various Artists".into();
        apply_online_metadata(&mut with_album_artist, &meta);
        assert_eq!(with_album_artist.album_artist, "Various Artists");
    }
}
