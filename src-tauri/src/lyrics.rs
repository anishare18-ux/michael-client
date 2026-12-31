use crate::db;
use crate::models::{now_ms, LyricsResult, Track};
use rusqlite::Connection;
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::time::Duration;
use urlencoding::encode;

const USER_AGENT: &str = "MichaelCLIENT/0.1.0 (Windows desktop music player; LRCLIB client)";
const MISS_TTL_MS: i64 = 24 * 60 * 60 * 1000;
const MAX_LRC_BYTES: u64 = 1024 * 1024;

fn lrclib_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout(Duration::from_secs(10))
        .user_agent(USER_AGENT)
        .build()
}

fn looks_like_synced_lrc(text: &str) -> bool {
    text.lines().any(|line| {
        let trimmed = line.trim_start();
        let mut chars = trimmed.chars();
        matches!(chars.next(), Some('['))
            && chars.next().map(|c| c.is_ascii_digit()).unwrap_or(false)
            && trimmed.contains(':')
    })
}

fn read_sidecar_lrc(path: &Path) -> Option<LyricsResult> {
    let lrc_path = path.with_extension("lrc");
    let metadata = fs::metadata(&lrc_path).ok()?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_LRC_BYTES {
        return None;
    }
    let text = fs::read_to_string(&lrc_path).ok()?;
    if text.trim().is_empty() {
        return None;
    }
    let synced = looks_like_synced_lrc(&text);
    Some(LyricsResult {
        source: "lrc".to_string(),
        synced_lyrics: if synced { Some(text.clone()) } else { None },
        plain_lyrics: if synced { None } else { Some(text) },
        instrumental: false,
        found: true,
        cached: false,
    })
}

fn parse_lrclib(value: &Value) -> LyricsResult {
    let synced = value
        .get("syncedLyrics")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let plain = value
        .get("plainLyrics")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let instrumental = value.get("instrumental").and_then(Value::as_bool).unwrap_or(false);
    let found = instrumental || synced.is_some() || plain.is_some();
    LyricsResult {
        source: if found { "lrclib".to_string() } else { "none".to_string() },
        synced_lyrics: if instrumental { None } else { synced },
        plain_lyrics: if instrumental { None } else { plain },
        instrumental,
        found,
        cached: false,
    }
}

fn not_found() -> LyricsResult {
    LyricsResult {
        source: "none".to_string(),
        synced_lyrics: None,
        plain_lyrics: None,
        instrumental: false,
        found: false,
        cached: false,
    }
}

fn search_fallback(agent: &ureq::Agent, track: &Track) -> Result<Option<LyricsResult>, String> {
    let url = format!(
        "https://lrclib.net/api/search?track_name={}&artist_name={}",
        encode(track.title.trim()),
        encode(track.artist.trim())
    );
    let response = match agent.get(&url).call() {
        Ok(response) => response,
        Err(ureq::Error::Status(404, _)) => return Ok(None),
        Err(ureq::Error::Status(code, _)) => return Err(format!("LRCLIB ответил кодом {code}.")),
        Err(ureq::Error::Transport(err)) => return Err(format!("Нет связи с LRCLIB: {err}")),
    };
    let items: Value = response
        .into_json()
        .map_err(|e| format!("Некорректный ответ LRCLIB: {e}"))?;
    let Some(array) = items.as_array() else {
        return Ok(None);
    };
    let target_ms = track.duration_ms.max(0);
    let mut best: Option<(f64, LyricsResult)> = None;
    for item in array {
        let parsed = parse_lrclib(item);
        if !parsed.found {
            continue;
        }
        let duration_ms = item
            .get("duration")
            .and_then(Value::as_f64)
            .map(|s| (s * 1000.0) as i64)
            .unwrap_or(0);
        let diff = if target_ms > 0 && duration_ms > 0 {
            (duration_ms - target_ms).abs() as f64 / 1000.0
        } else {
            0.0
        };
        if target_ms > 0 && duration_ms > 0 && diff > 8.0 {
            continue;
        }
        let synced_bonus = if parsed.synced_lyrics.is_some() || parsed.instrumental { 0.0 } else { 4.0 };
        let score = diff + synced_bonus;
        if best.as_ref().map(|(best_score, _)| score < *best_score).unwrap_or(true) {
            best = Some((score, parsed));
        }
    }
    Ok(best.map(|(_, result)| result))
}

fn fetch_lrclib(agent: &ureq::Agent, track: &Track) -> Result<Option<LyricsResult>, String> {
    let duration_secs = (track.duration_ms.max(0) as f64 / 1000.0).round() as i64;
    let exact_url = format!(
        "https://lrclib.net/api/get?track_name={}&artist_name={}&album_name={}&duration={}",
        encode(track.title.trim()),
        encode(track.artist.trim()),
        encode(track.album.trim()),
        duration_secs
    );
    match agent.get(&exact_url).call() {
        Ok(response) => {
            let value: Value = response
                .into_json()
                .map_err(|e| format!("Некорректный ответ LRCLIB: {e}"))?;
            let parsed = parse_lrclib(&value);
            if parsed.found {
                Ok(Some(parsed))
            } else {
                search_fallback(agent, track)
            }
        }
        Err(ureq::Error::Status(404, _)) | Err(ureq::Error::Status(400, _)) => search_fallback(agent, track),
        Err(ureq::Error::Status(code, _)) if code == 429 => {
            Err("LRCLIB временно ограничил запросы. Попробуйте позже.".to_string())
        }
        Err(ureq::Error::Status(code, _)) if code >= 500 => {
            Err(format!("Сервис LRCLIB временно недоступен (код {code})."))
        }
        Err(ureq::Error::Status(code, _)) => Err(format!("LRCLIB ответил кодом {code}.")),
        Err(ureq::Error::Transport(err)) => Err(format!("Нет связи с LRCLIB: {err}")),
    }
}

/// Ищет текст: сначала локальный .lrc рядом с файлом, затем кэш SQLite и LRCLIB.
pub fn fetch_lyrics(conn: &Connection, track: &Track) -> Result<LyricsResult, String> {
    // 1. Локальный .lrc имеет приоритет и не кэшируется в БД.
    if track.provider == "local" {
        if let Some(stored) = db::find_track(conn, &track.id).map_err(|e| e.to_string())? {
            if let Some(path) = stored.path.as_deref() {
                if let Some(result) = read_sidecar_lrc(Path::new(path)) {
                    return Ok(result);
                }
            }
        }
    }

    // 2. Кэш: найденные результаты бессрочны, промахи — на 24 часа.
    if let Some((mut cached, fetched_at)) = db::cached_lyrics(conn, &track.id).map_err(|e| e.to_string())? {
        let fresh_enough = cached.found || now_ms() - fetched_at < MISS_TTL_MS;
        if fresh_enough {
            cached.cached = true;
            return Ok(cached);
        }
    }

    // 3. LRCLIB.
    let agent = lrclib_agent();
    let result = match fetch_lrclib(&agent, track)? {
        Some(found) => found,
        None => not_found(),
    };
    let _ = db::store_lyrics_cache(conn, &track.id, &result);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn synced_detection_requires_time_tag_at_line_start() {
        assert!(looks_like_synced_lrc("[00:12.34]Привет"));
        assert!(looks_like_synced_lrc("текст\n[01:02]Вторая"));
        assert!(!looks_like_synced_lrc("обычный текст [00:12] внутри"));
        assert!(!looks_like_synced_lrc("[ar:Исполнитель]"));
        assert!(!looks_like_synced_lrc(""));
    }

    #[test]
    fn parse_lrclib_extracts_synced_plain_and_instrumental() {
        let value: Value = serde_json::from_str(
            r#"{"syncedLyrics":"[00:01.00]Строка","plainLyrics":"Строка","instrumental":false}"#,
        )
        .unwrap();
        let parsed = parse_lrclib(&value);
        assert!(parsed.found);
        assert_eq!(parsed.source, "lrclib");
        assert_eq!(parsed.synced_lyrics.as_deref(), Some("[00:01.00]Строка"));
        assert_eq!(parsed.plain_lyrics.as_deref(), Some("Строка"));
        assert!(!parsed.instrumental && !parsed.cached);

        let instrumental: Value = serde_json::from_str(
            r#"{"syncedLyrics":"[00:01.00]x","plainLyrics":"x","instrumental":true}"#,
        )
        .unwrap();
        let parsed = parse_lrclib(&instrumental);
        assert!(parsed.found && parsed.instrumental);
        assert!(parsed.synced_lyrics.is_none() && parsed.plain_lyrics.is_none());

        let empty: Value = serde_json::from_str(r#"{"syncedLyrics":"  ","plainLyrics":null}"#).unwrap();
        let parsed = parse_lrclib(&empty);
        assert!(!parsed.found);
        assert_eq!(parsed.source, "none");
    }

    #[test]
    fn sidecar_lrc_file_is_preferred_and_typed_correctly() {
        let dir = std::env::temp_dir().join(format!("sphera-lyrics-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let audio = dir.join("song.mp3");
        std::fs::write(&audio, b"not audio").unwrap();
        assert!(read_sidecar_lrc(&audio).is_none());

        std::fs::write(dir.join("song.lrc"), "[00:01.00]Синхронная строка\n").unwrap();
        let synced = read_sidecar_lrc(&audio).unwrap();
        assert_eq!(synced.source, "lrc");
        assert!(synced.found && !synced.cached);
        assert!(synced.synced_lyrics.is_some());
        assert!(synced.plain_lyrics.is_none());

        std::fs::write(dir.join("song.lrc"), "Просто текст\nБез времени\n").unwrap();
        let plain = read_sidecar_lrc(&audio).unwrap();
        assert!(plain.synced_lyrics.is_none());
        assert_eq!(plain.plain_lyrics.as_deref(), Some("Просто текст\nБез времени\n"));

        std::fs::write(dir.join("song.lrc"), "   \n").unwrap();
        assert!(read_sidecar_lrc(&audio).is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fetch_lyrics_uses_sidecar_before_database_or_network() {
        let dir = std::env::temp_dir().join(format!("sphera-lyrics-db-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let audio = dir.join("local.mp3");
        let lrc = dir.join("local.lrc");
        std::fs::write(&audio, b"x").unwrap();
        std::fs::write(&lrc, "[00:02.00]Локальный текст").unwrap();

        let conn = Connection::open_in_memory().unwrap();
        db::init(&conn).unwrap();
        let path = audio.to_string_lossy().to_string();
        let scanned = crate::models::ScannedTrack {
            id: "local:lrc-test".into(),
            path: path.clone(),
            title: "Song".into(),
            artist: "Artist".into(),
            album: String::new(),
            album_artist: String::new(),
            genre: String::new(),
            duration_ms: 2000,
            year: None,
            track_no: None,
            bitrate: None,
            sample_rate: None,
            format: "mp3".into(),
            cover_bytes: None,
            cover_ext: None,
        };
        db::upsert_local_track(&conn, &scanned, None).unwrap();
        let track = Track {
            id: "local:lrc-test".into(),
            provider: "local".into(),
            title: "Song".into(),
            artist: "Artist".into(),
            album: String::new(),
            album_artist: String::new(),
            genre: String::new(),
            duration_ms: 2000,
            year: None,
            track_no: None,
            source_url: Some(path),
            cover_url: None,
            preview_url: None,
            bitrate: None,
            format: Some("mp3".into()),
            added_at: 0,
        };
        let result = fetch_lyrics(&conn, &track).unwrap();
        assert_eq!(result.source, "lrc");
        assert!(result.synced_lyrics.unwrap().contains("Локальный текст"));
        assert!(!result.cached);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
