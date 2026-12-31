use crate::models::{now_ms, StreamInfo, Track};
use serde_json::Value;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn ytdlp_command(path: &Path) -> Command {
    let mut command = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

fn stderr_tail(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return "yt-dlp завершился с ошибкой без описания.".to_string();
    }
    let tail: String = trimmed.chars().rev().take(500).collect::<String>().chars().rev().collect();
    tail
}

pub fn ytdlp_version(path: &Path) -> Option<String> {
    if !path.exists() {
        return None;
    }
    let output = ytdlp_command(path).arg("--version").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if version.is_empty() {
        None
    } else {
        Some(version)
    }
}

fn thumb_from_entry(entry: &Value, id: &str) -> Option<String> {
    let mut best: Option<(u64, String)> = None;
    if let Some(items) = entry.get("thumbnails").and_then(Value::as_array) {
        for item in items {
            let Some(url) = item.get("url").and_then(Value::as_str) else {
                continue;
            };
            if !url.starts_with("https://") {
                continue;
            }
            let width = item.get("width").and_then(Value::as_u64).unwrap_or(0);
            let replace = match &best {
                Some((best_width, _)) => width > *best_width,
                None => true,
            };
            if replace {
                best = Some((width, url.to_string()));
            }
        }
    }
    if let Some((_, url)) = best {
        return Some(url);
    }
    Some(format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg"))
}

/// Поиск через yt-dlp: `ytsearchN:` по YouTube. Никакие страницы не скачиваются
/// и не сохраняются — только метаданные выдачи.
pub fn search(ytdlp: &Path, query: &str, source: &str, limit: u32) -> Result<Vec<Track>, String> {
    if !ytdlp.exists() {
        return Err("Компонент yt-dlp не найден. Переустановите приложение.".to_string());
    }
    let query = query.trim();
    if query.is_empty() {
        return Err("Введите поисковый запрос.".to_string());
    }
    if source != "youtube" {
        return Err("Неизвестный источник. Доступен только YouTube.".to_string());
    }
    // yt-dlp умеет отдавать любые первые N результатов поиска YouTube; ограничение
    // в 200 нужно только чтобы один запрос не занимал процесс слишком надолго.
    let limit = limit.clamp(1, 200);
    let spec = format!("ytsearch{limit}:{query}");

    let output = ytdlp_command(ytdlp)
        .args([
            "--flat-playlist",
            "--dump-single-json",
            "--no-warnings",
            "--ignore-errors",
            "--socket-timeout",
            "15",
        ])
        .arg(&spec)
        .output()
        .map_err(|e| format!("Не удалось запустить yt-dlp: {e}"))?;

    if output.stdout.is_empty() {
        return Err(format!("Поиск не дал результатов: {}", stderr_tail(&output.stderr)));
    }
    let root: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Не удалось разобрать ответ yt-dlp: {e}"))?;
    let entries = root
        .get("entries")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let now = now_ms();
    let mut tracks = Vec::new();
    for entry in entries {
        let Some(id) = entry.get("id").and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        // Берём только идентификаторы YouTube (11 символов), чтобы не подставлять
        // в ссылку произвольные строки из ответа.
        if id.is_empty() || id.len() > 32 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            continue;
        }
        let Some(title) = entry
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
        else {
            continue;
        };
        let artist = entry
            .get("uploader")
            .and_then(Value::as_str)
            .or_else(|| entry.get("channel").and_then(Value::as_str))
            .unwrap_or("Неизвестный исполнитель")
            .trim()
            .to_string();
        let duration_seconds = entry
            .get("duration")
            .and_then(Value::as_f64)
            .filter(|d| d.is_finite() && *d > 0.0)
            .unwrap_or(0.0);
        tracks.push(Track {
            id: format!("youtube:{id}"),
            provider: "youtube".to_string(),
            title: title.to_string(),
            artist,
            album: String::new(),
            album_artist: String::new(),
            genre: String::new(),
            duration_ms: (duration_seconds * 1000.0).round() as i64,
            year: None,
            track_no: None,
            source_url: Some(format!("https://www.youtube.com/watch?v={id}")),
            cover_url: thumb_from_entry(&entry, id),
            preview_url: None,
            bitrate: None,
            format: Some("M4A".to_string()),
            added_at: now,
        });
    }
    Ok(tracks)
}

fn validate_source(track: &Track) -> Result<&str, String> {
    let Some(url) = track.source_url.as_deref() else {
        return Err("У трека нет ссылки на источник.".to_string());
    };
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) || url.starts_with('-') {
        return Err("Недопустимая ссылка на источник.".to_string());
    }
    match track.provider.as_str() {
        "youtube" if url.starts_with("https://www.youtube.com/watch?v=") || url.starts_with("https://youtu.be/") => {
            Ok(url)
        }
        _ => Err("Ссылка не относится к поддерживаемому источнику.".to_string()),
    }
}

/// Формат аудиопотока: сначала M4A, затем любой лучший аудиопоток.
const AUDIO_FORMAT: &str = "bestaudio[ext=m4a]/bestaudio/best";
/// Формат видеоряда для фона: по возможности H.264/MP4 до 720p (лучше всего
/// декодируется WebView2), затем любой видеоформат до 720p. Формат одиночный,
/// поэтому yt-dlp возвращает одну ссылку; звук фонового видео не используется.
const VIDEO_FORMAT: &str = "bestvideo[height<=720][ext=mp4][vcodec^=avc1]/bestvideo[height<=720][ext=mp4]/bestvideo[height<=720]/bestvideo[vcodec!=none]/best[height<=720][vcodec!=none]/best[vcodec!=none]";

/// Формат для сохранения в офлайн-библиотеку: только аудиодорожка в контейнере,
/// который понимает библиотека (m4a в приоритете — он есть почти у всех роликов
/// YouTube). Без ffmpeg перекодирование не делается, поэтому неподдерживаемые
/// контейнеры (например, webm) пропускаются, а не сохраняются «как есть».
const DOWNLOAD_FORMAT: &str = "bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio[ext=ogg]/bestaudio[ext=opus]/bestaudio[ext=aac]/bestaudio[ext=flac]/bestaudio[ext=wav]";
/// Максимальный размер обложки, которую скачиваем для сохранённого трека.
const MAX_DOWNLOAD_COVER_BYTES: u64 = 8 * 1024 * 1024;

fn resolve_format_url(ytdlp: &Path, track: &Track, format: &str) -> Result<String, String> {
    if !ytdlp.exists() {
        return Err("Компонент yt-dlp не найден. Переустановите приложение.".to_string());
    }
    let url = validate_source(track)?;
    let output = ytdlp_command(ytdlp)
        .args([
            "--no-warnings",
            "--no-playlist",
            "--socket-timeout",
            "15",
            "--retries",
            "2",
            "-f",
            format,
            "-g",
            "--",
            url,
        ])
        .output()
        .map_err(|e| format!("Не удалось запустить yt-dlp: {e}"))?;
    if !output.status.success() && output.stdout.is_empty() {
        return Err(format!("Источник не отдал поток: {}", stderr_tail(&output.stderr)));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let media_url = stdout
        .lines()
        .map(str::trim)
        .find(|line| line.starts_with("https://") || line.starts_with("http://"))
        .map(str::to_string)
        .ok_or_else(|| format!("Не удалось получить ссылку на поток: {}", stderr_tail(&output.stderr)))?;
    if media_url.contains(".m3u8") {
        return Err("Источник отдал HLS-поток, который не поддерживается проигрывателем «Michael CLIENT».".to_string());
    }
    Ok(media_url)
}

/// Получает свежий прямой URL аудиопотока YouTube через yt-dlp.
/// Ссылки временные, поэтому запрашиваются непосредственно перед воспроизведением.
pub fn resolve(ytdlp: &Path, track: &Track) -> Result<StreamInfo, String> {
    let media_url = resolve_format_url(ytdlp, track, AUDIO_FORMAT)?;
    Ok(StreamInfo {
        url: media_url,
        kind: "direct".to_string(),
        provider: track.provider.clone(),
    })
}

/// Получает свежий прямой URL видеоряда YouTube для фона плеера.
/// Это отдельный видеопоток без звука; если YouTube не отдаёт видео, интерфейс
/// просто оставляет выбранные пользователем обои.
pub fn resolve_video(ytdlp: &Path, track: &Track) -> Result<String, String> {
    resolve_format_url(ytdlp, track, VIDEO_FORMAT)
}

/// Скачивает аудиодорожку публичного ролика YouTube в `dest_dir` для офлайн-библиотеки.
/// Возвращает путь к готовому аудиофайлу в поддерживаемом контейнере (m4a и т.п.).
/// Скачивание возможно только для `provider == "youtube"` и только по проверенной
/// ссылке YouTube; для Spotify поток не запрашивается — интерфейс сначала находит
/// публичную версию на YouTube.
pub fn download_audio(ytdlp: &Path, track: &Track, dest_dir: &Path) -> Result<PathBuf, String> {
    let url = validate_source(track)?;
    if !ytdlp.exists() {
        return Err("Компонент yt-dlp не найден. Переустановите приложение.".to_string());
    }
    std::fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Не удалось создать временную папку для скачивания: {e}"))?;
    let template = dest_dir.join("audio.%(ext)s");
    let output = ytdlp_command(ytdlp)
        .args([
            "--no-warnings",
            "--no-playlist",
            "--no-progress",
            "--socket-timeout",
            "20",
            "--retries",
            "3",
            "-f",
            DOWNLOAD_FORMAT,
            "-o",
        ])
        .arg(&template)
        .arg("--")
        .arg(url)
        .output()
        .map_err(|e| format!("Не удалось запустить yt-dlp: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "Не удалось скачать аудио (возможно, ролик недоступен или формат не поддерживается): {}",
            stderr_tail(&output.stderr)
        ));
    }
    let mut found: Option<PathBuf> = None;
    if let Ok(entries) = std::fs::read_dir(dest_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("audio.") && !name.ends_with(".part") && crate::library::is_supported_audio(&path) {
                found = Some(path);
                break;
            }
        }
    }
    found.ok_or_else(|| {
        "yt-dlp завершился, но аудиофайл в поддерживаемом формате не найден. Возможно, у ролика только видеодорожка."
            .to_string()
    })
}

fn cover_extension(mime: Option<&str>) -> &'static str {
    match mime.unwrap_or("").to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/webp" => "webp",
        _ => "jpg",
    }
}

/// Скачивает обложку (например, превью YouTube) для сохранённого офлайн-трека.
/// Ошибки сети или неподходящий адрес не считаются фатальными: трек сохранится без обложки.
pub fn fetch_cover(url: &str) -> Option<(Vec<u8>, String)> {
    let url = url.trim();
    if !url.starts_with("https://") || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout(Duration::from_secs(15))
        .build();
    let response = agent.get(url).call().ok()?;
    let content_type = response.header("content-type").map(str::to_string);
    let ext = cover_extension(content_type.as_deref());
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(MAX_DOWNLOAD_COVER_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_DOWNLOAD_COVER_BYTES {
        return None;
    }
    Some((bytes, ext.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn remote_track(provider: &str, url: &str) -> Track {
        Track {
            id: "x".into(),
            provider: provider.into(),
            title: "t".into(),
            artist: String::new(),
            album: String::new(),
            album_artist: String::new(),
            genre: String::new(),
            duration_ms: 0,
            year: None,
            track_no: None,
            source_url: Some(url.into()),
            cover_url: None,
            preview_url: None,
            bitrate: None,
            format: None,
            added_at: 0,
        }
    }

    #[test]
    fn validate_source_accepts_only_youtube_links() {
        assert!(validate_source(&remote_track("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ")).is_ok());
        assert!(validate_source(&remote_track("youtube", "https://youtu.be/dQw4w9WgXcQ")).is_ok());

        assert!(validate_source(&remote_track("youtube", "https://soundcloud.com/artist/track")).is_err());
        assert!(validate_source(&remote_track("soundcloud", "https://soundcloud.com/artist/track")).is_err());
        assert!(validate_source(&remote_track("spotify", "https://open.spotify.com/track/x")).is_err());
        assert!(validate_source(&remote_track("youtube", "--exec=evil")).is_err());
        assert!(validate_source(&remote_track("youtube", "https://www.youtube.com/watch?v=abc\n--exec=evil")).is_err());
        assert!(validate_source(&remote_track("youtube", "http://www.youtube.com/watch?v=abc")).is_err());
        assert!(validate_source(&remote_track("youtube", "https://www.youtube.com.evil.test/watch?v=abc")).is_err());
        let mut no_url = remote_track("youtube", "https://youtu.be/x");
        no_url.source_url = None;
        assert!(validate_source(&no_url).is_err());
    }

    #[test]
    fn thumb_prefers_largest_https_image_and_falls_back_to_youtube_thumbnail() {
        let entry: Value = serde_json::from_str(
            r#"{"thumbnails":[
                {"url":"http://insecure.test/a.jpg","width":2000},
                {"url":"https://img.test/small.jpg","width":120},
                {"url":"https://img.test/large.jpg","width":480},
                {"url":"https://img.test/medium.jpg","width":480}
            ]}"#,
        )
        .unwrap();
        assert_eq!(thumb_from_entry(&entry, "id").as_deref(), Some("https://img.test/large.jpg"));
        assert_eq!(thumb_from_entry(&Value::Null, "abc").as_deref(), Some("https://i.ytimg.com/vi/abc/mqdefault.jpg"));

        let only_http: Value = serde_json::from_str(r#"{"thumbnails":[{"url":"http://x.test/a.jpg","width":100}]}"#).unwrap();
        assert_eq!(thumb_from_entry(&only_http, "id").as_deref(), Some("https://i.ytimg.com/vi/id/mqdefault.jpg"));
    }

    #[test]
    fn stderr_tail_handles_empty_and_long_output() {
        assert!(stderr_tail(b"").contains("без описания"));
        assert!(stderr_tail(b"  boom  ").contains("boom"));
        let long = "x".repeat(700);
        assert_eq!(stderr_tail(long.as_bytes()).chars().count(), 500);
    }

    #[test]
    fn search_rejects_empty_query_unknown_source_and_soundcloud_without_spawning() {
        let fake = Path::new("definitely-not-existing-yt-dlp-binary");
        assert!(search(fake, "query", "youtube", 5).unwrap_err().contains("yt-dlp"));
        // Проверка аргументов до запуска процесса: файл-заглушка существует, но не исполняется.
        let dir = std::env::temp_dir().join(format!("sphera-online-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dummy = dir.join("yt-dlp-dummy.exe");
        std::fs::write(&dummy, b"").unwrap();
        assert!(search(&dummy, "   ", "youtube", 5).unwrap_err().contains("запрос"));
        assert!(search(&dummy, "query", "soundcloud", 5).unwrap_err().contains("Неизвестный источник"));
        assert!(search(&dummy, "query", "spotify", 5).unwrap_err().contains("Неизвестный источник"));
        assert!(resolve(&dummy, &remote_track("youtube", "https://evil.test/x")).unwrap_err().contains("источник"));
        assert!(resolve(&dummy, &remote_track("soundcloud", "https://soundcloud.com/a/b")).unwrap_err().contains("источник"));
        assert!(resolve_video(&dummy, &remote_track("youtube", "https://evil.test/x")).unwrap_err().contains("источник"));
        assert!(resolve_video(&dummy, &remote_track("spotify", "https://open.spotify.com/track/x")).unwrap_err().contains("источник"));
        assert!(resolve_video(Path::new("definitely-not-existing-yt-dlp-binary"), &remote_track("youtube", "https://youtu.be/dQw4w9WgXcQ"))
            .unwrap_err()
            .contains("yt-dlp"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn video_format_is_single_stream_capped_at_720p_and_never_audio_only() {
        assert!(VIDEO_FORMAT.contains("height<=720"));
        assert!(VIDEO_FORMAT.contains("vcodec!=none"));
        assert!(VIDEO_FORMAT.contains("vcodec^=avc1"));
        assert!(VIDEO_FORMAT.contains("ext=mp4"));
        // Селектор не содержит «+», иначе yt-dlp вернул бы две ссылки (видео и аудио).
        assert!(!VIDEO_FORMAT.contains('+'));
    }

    #[test]
    fn download_format_only_uses_audio_containers_supported_by_library() {
        // Никакого видео и склейки дорожек: только одиночная аудиодорожка.
        assert!(!DOWNLOAD_FORMAT.contains('+'));
        assert!(!DOWNLOAD_FORMAT.contains("video"));
        assert!(DOWNLOAD_FORMAT.starts_with("bestaudio[ext=m4a]"));
        for ext in ["m4a", "mp3", "ogg", "opus", "aac", "flac", "wav"] {
            assert!(DOWNLOAD_FORMAT.contains(&format!("bestaudio[ext={ext}]")), "{ext}");
            assert!(crate::library::is_supported_audio(Path::new(&format!("audio.{ext}"))), "{ext}");
        }
    }

    #[test]
    fn download_audio_rejects_non_youtube_sources_and_missing_ytdlp() {
        let fake = Path::new("definitely-not-existing-yt-dlp-binary");
        let dest = std::env::temp_dir().join(format!("sphera-download-test-{}", std::process::id()));
        let spotify = remote_track("spotify", "https://open.spotify.com/track/x");
        assert!(download_audio(fake, &spotify, &dest).unwrap_err().contains("источник"));
        let youtube = remote_track("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        assert!(download_audio(fake, &youtube, &dest).unwrap_err().contains("yt-dlp"));
        let evil = remote_track("youtube", "https://evil.test/audio");
        assert!(download_audio(fake, &evil, &dest).unwrap_err().contains("источник"));
        let _ = std::fs::remove_dir_all(&dest);
    }

    #[test]
    fn cover_fetching_validates_urls_and_mime_types() {
        assert_eq!(cover_extension(Some("image/png")), "png");
        assert_eq!(cover_extension(Some("IMAGE/WEBP")), "webp");
        assert_eq!(cover_extension(Some("image/jpeg")), "jpg");
        assert_eq!(cover_extension(None), "jpg");
        assert!(fetch_cover("http://insecure.test/cover.jpg").is_none());
        assert!(fetch_cover("https://evil.test/cover.jpg\n--x").is_none());
        assert!(fetch_cover("not a url").is_none());
    }
}
