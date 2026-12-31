use crate::db;
use crate::models::{ScannedTrack, ScanReport};
use crate::util::{display_path, path_starts_with, sha256_hex};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::tag::{Accessor, ItemKey};
use rusqlite::Connection;
use std::fs;
use std::path::Path;
use walkdir::WalkDir;

pub const SUPPORTED_EXTENSIONS: &[&str] = &["mp3", "flac", "ogg", "oga", "opus", "m4a", "aac", "wav"];
const MAX_COVER_BYTES: usize = 12 * 1024 * 1024;

fn extension_lower(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
}

pub fn is_supported_audio(path: &Path) -> bool {
    extension_lower(path)
        .map(|ext| SUPPORTED_EXTENSIONS.contains(&ext.as_str()))
        .unwrap_or(false)
}

/// Имя файла во внутренней офлайн-библиотеке: содержимое адресуется по SHA-256,
/// поэтому повторная загрузка того же файла не создаёт копию.
pub fn offline_file_name(digest: &str, ext: &str) -> String {
    let short = &digest[..digest.len().min(16)];
    format!("{}.{}", short.to_ascii_lowercase(), ext.to_ascii_lowercase())
}

fn should_skip_dir(entry: &walkdir::DirEntry) -> bool {
    if !entry.file_type().is_dir() || entry.depth() == 0 {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    name.starts_with('.') || name == "$RECYCLE.BIN" || name == "System Volume Information"
}

fn clean_text(value: Option<std::borrow::Cow<'_, str>>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn picture_extension(mime: Option<&str>) -> String {
    match mime.unwrap_or("").to_ascii_lowercase().as_str() {
        "image/png" => "png".to_string(),
        "image/webp" => "webp".to_string(),
        "image/gif" => "gif".to_string(),
        _ => "jpg".to_string(),
    }
}

pub fn cleanup_cover_files(covers_dir: &Path, track_id: &str) {
    let safe_id = track_id.replace(':', "_");
    if let Ok(entries) = fs::read_dir(covers_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&format!("{safe_id}.")) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

/// Сохраняет обложку трека в папку данных, предварительно удалив старые файлы обложки.
pub fn write_cover_file(covers_dir: &Path, scanned: &ScannedTrack) -> Result<Option<String>, String> {
    cleanup_cover_files(covers_dir, &scanned.id);
    match (&scanned.cover_bytes, &scanned.cover_ext) {
        (Some(bytes), Some(ext)) => {
            fs::create_dir_all(covers_dir).map_err(|e| format!("Не удалось создать папку для обложек: {e}"))?;
            let safe_id = scanned.id.replace(':', "_");
            let target = covers_dir.join(format!("{safe_id}.{ext}"));
            fs::write(&target, bytes).map_err(|e| format!("Не удалось сохранить обложку: {e}"))?;
            Ok(Some(display_path(&target)))
        }
        _ => Ok(None),
    }
}

/// Читает теги из `metadata_path`, но привязывает трек к пути `stored_path`
/// (используется при импорте копии файла в офлайн-библиотеку).
pub fn read_track_at(metadata_path: &Path, stored_path: &Path) -> Result<ScannedTrack, String> {
    let display = display_path(stored_path);
    let id = format!("local:{}", &sha256_hex(display.as_bytes())[..20]);
    let tagged = lofty::read_from_path(metadata_path).map_err(|e| e.to_string())?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());

    let file_stem = metadata_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Без названия")
        .to_string();
    let title = clean_text(tag.and_then(|t| t.title())).unwrap_or(file_stem);
    let artist = clean_text(tag.and_then(|t| t.artist())).unwrap_or_else(|| "Неизвестный исполнитель".to_string());
    let album = clean_text(tag.and_then(|t| t.album())).unwrap_or_else(|| "Без альбома".to_string());
    let album_artist = tag
        .and_then(|t| t.get_string(&ItemKey::AlbumArtist))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| artist.clone());
    let genre = clean_text(tag.and_then(|t| t.genre())).unwrap_or_default();
    let year = tag.and_then(|t| t.year()).map(i64::from);
    let track_no = tag.and_then(|t| t.track()).map(i64::from);

    let props = tagged.properties();
    let duration_ms = props.duration().as_millis() as i64;
    let bitrate = props.audio_bitrate().map(i64::from);
    let sample_rate = props.sample_rate().map(i64::from);
    let format = extension_lower(metadata_path).unwrap_or_default().to_ascii_uppercase();

    let picture = tag.and_then(|t| {
        t.pictures()
            .iter()
            .find(|p| p.pic_type() == PictureType::CoverFront)
            .or_else(|| t.pictures().first())
    });
    let (cover_bytes, cover_ext) = match picture {
        Some(pic) if !pic.data().is_empty() && pic.data().len() <= MAX_COVER_BYTES => {
            let mime = pic.mime_type().map(|m| m.as_str().to_string());
            (Some(pic.data().to_vec()), Some(picture_extension(mime.as_deref())))
        }
        _ => (None, None),
    };

    Ok(ScannedTrack {
        id,
        path: display,
        title,
        artist,
        album,
        album_artist,
        genre,
        duration_ms,
        year,
        track_no,
        bitrate,
        sample_rate,
        format,
        cover_bytes,
        cover_ext,
    })
}

pub fn read_track(path: &Path) -> Result<ScannedTrack, String> {
    read_track_at(path, path)
}

pub fn scan_folder(
    conn: &mut Connection,
    folder_display: &str,
    folder_canonical: &Path,
    covers_dir: &Path,
) -> Result<ScanReport, String> {
    if let Err(e) = fs::create_dir_all(covers_dir) {
        return Err(format!("Не удалось создать папку для обложек: {e}"));
    }

    let existing: Vec<(String, String)> = db::local_track_paths(conn).map_err(|e| e.to_string())?;
    let mut existing_in_folder: std::collections::HashMap<String, String> = existing
        .into_iter()
        .filter(|(_, path)| path_starts_with(path, folder_display))
        .map(|(id, path)| (path, id))
        .collect();

    let mut report = ScanReport::default();
    let mut seen_paths: std::collections::HashSet<String> = std::collections::HashSet::new();

    for entry in WalkDir::new(folder_canonical)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| !should_skip_dir(e))
    {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                report.skipped += 1;
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_supported_audio(path) {
            continue;
        }
        let scanned = match read_track(path) {
            Ok(track) => track,
            Err(_) => {
                report.skipped += 1;
                continue;
            }
        };
        seen_paths.insert(scanned.path.clone());

        let cover_file = match write_cover_file(covers_dir, &scanned) {
            Ok(file) => file,
            Err(_) => {
                report.skipped += 1;
                continue;
            }
        };

        let cover_ref = cover_file.as_deref();
        match db::upsert_local_track(conn, &scanned, cover_ref) {
            Ok(was_new) => {
                if was_new {
                    report.added += 1;
                } else {
                    report.updated += 1;
                }
                report.total += 1;
                existing_in_folder.remove(&scanned.path);
            }
            Err(_) => {
                report.skipped += 1;
            }
        }
    }

    // Треки, которые были в этой папке раньше, но исчезли с диска.
    let stale: Vec<String> = existing_in_folder.into_values().collect();
    if !stale.is_empty() {
        let mut removed = 0i64;
        for id in &stale {
            cleanup_cover_files(covers_dir, id);
        }
        if db::delete_tracks(conn, &stale).is_ok() {
            removed = stale.len() as i64;
        }
        report.removed += removed;
    }

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_extensions_are_checked_case_insensitively() {
        for name in ["a.mp3", "b.FLAC", "c.opus", "d.Oga", "e.m4a", "f.aac", "g.wav", "h.ogg"] {
            assert!(is_supported_audio(Path::new(name)), "{name}");
        }
        for name in ["clip.mp4", "cover.jpg", "notes.txt", "noext"] {
            assert!(!is_supported_audio(Path::new(name)), "{name}");
        }
    }

    #[test]
    fn offline_file_name_is_content_addressed_and_normalized() {
        let digest = "ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
        assert_eq!(offline_file_name(digest, "MP3"), "abcdef0123456789.mp3");
        assert_eq!(offline_file_name("abc", "flac"), "abc.flac");
    }
}
