use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// SHA-256 файла потоково, без загрузки всего содержимого в память.
pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Убирает Windows-префикс `\\?\` у канонизированных путей, чтобы пути выглядели обычно.
pub fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    if let Some(stripped) = text.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        text
    }
}

pub fn normalize_folder(input: &str) -> Result<(String, PathBuf), String> {
    let raw = PathBuf::from(input.trim());
    if !raw.exists() {
        return Err("Папка не найдена.".to_string());
    }
    if !raw.is_dir() {
        return Err("Указанный путь не является папкой.".to_string());
    }
    let canonical = std::fs::canonicalize(&raw).map_err(|e| format!("Не удалось открыть папку: {e}"))?;
    let display = display_path(&canonical);
    Ok((display, canonical))
}

pub fn path_starts_with(path: &str, folder: &str) -> bool {
    let p = Path::new(path);
    let f = Path::new(folder);
    p.starts_with(f)
}

/// Проверяет, что существующий файл лежит внутри указанной папки (с учётом канонизации путей).
pub fn path_is_inside(dir: &Path, file: &Path) -> bool {
    let Ok(dir) = std::fs::canonicalize(dir) else {
        return false;
    };
    let Ok(file) = std::fs::canonicalize(file) else {
        return false;
    };
    file != dir && file.starts_with(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_is_inside_distinguishes_managed_and_external_files() {
        let base = std::env::temp_dir().join(format!("sphera-util-inside-{}", std::process::id()));
        let managed = base.join("offline");
        let external = base.join("music");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&managed).unwrap();
        std::fs::create_dir_all(&external).unwrap();
        let inner = managed.join("song.mp3");
        let sibling = external.join("song.mp3");
        std::fs::write(&inner, b"a").unwrap();
        std::fs::write(&sibling, b"b").unwrap();

        assert!(path_is_inside(&managed, &inner));
        assert!(!path_is_inside(&managed, &sibling));
        assert!(!path_is_inside(&managed, &managed));
        assert!(!path_is_inside(&managed, &managed.join("missing.mp3")));

        let _ = std::fs::remove_dir_all(&base);
    }
}
