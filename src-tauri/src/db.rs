use crate::media::MediaState;
use crate::models::{now_ms, HistoryEntry, Playlist, ScannedTrack, Track};
use rusqlite::{params, Connection, Row};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

static PLAYLIST_SEQ: AtomicU64 = AtomicU64::new(0);

pub const TRACK_COLUMN_COUNT: usize = 19;

#[derive(Debug, Clone)]
pub struct StoredTrack {
    pub id: String,
    pub provider: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub genre: String,
    pub duration_ms: i64,
    pub year: Option<i64>,
    pub track_no: Option<i64>,
    pub path: Option<String>,
    pub source_url: Option<String>,
    pub cover_file: Option<String>,
    pub remote_cover_url: Option<String>,
    pub bitrate: Option<i64>,
    pub format: Option<String>,
    pub added_at: i64,
    pub preview_url: Option<String>,
}

impl StoredTrack {
    pub fn into_track(self, media: &MediaState) -> Track {
        let cover_url = match (&self.cover_file, &self.remote_cover_url) {
            (Some(file), _) => Some(media.cover_url(&self.id, Path::new(file))),
            (None, Some(url)) => Some(url.clone()),
            _ => None,
        };
        Track {
            id: self.id,
            provider: self.provider,
            title: self.title,
            artist: self.artist,
            album: self.album,
            album_artist: self.album_artist,
            genre: self.genre,
            duration_ms: self.duration_ms,
            year: self.year,
            track_no: self.track_no,
            source_url: self.source_url,
            cover_url,
            preview_url: self.preview_url,
            bitrate: self.bitrate,
            format: self.format,
            added_at: self.added_at,
        }
    }
}

pub fn track_columns(prefix: &str) -> String {
    let names = [
        "id",
        "provider",
        "title",
        "artist",
        "album",
        "album_artist",
        "genre",
        "duration_ms",
        "year",
        "track_no",
        "path",
        "source_url",
        "cover_file",
        "remote_cover_url",
        "bitrate",
        "sample_rate",
        "format",
        "added_at",
        "preview_url",
    ];
    names
        .iter()
        .map(|name| format!("{prefix}{name}"))
        .collect::<Vec<_>>()
        .join(", ")
}

pub fn map_track(row: &Row<'_>, offset: usize) -> rusqlite::Result<StoredTrack> {
    Ok(StoredTrack {
        id: row.get(offset)?,
        provider: row.get(offset + 1)?,
        title: row.get(offset + 2)?,
        artist: row.get(offset + 3)?,
        album: row.get(offset + 4)?,
        album_artist: row.get(offset + 5)?,
        genre: row.get(offset + 6)?,
        duration_ms: row.get(offset + 7)?,
        year: row.get(offset + 8)?,
        track_no: row.get(offset + 9)?,
        path: row.get(offset + 10)?,
        source_url: row.get(offset + 11)?,
        cover_file: row.get(offset + 12)?,
        remote_cover_url: row.get(offset + 13)?,
        bitrate: row.get(offset + 14)?,
        // offset + 15 — sample_rate: хранится в БД для полноты, в Track не передаётся.
        format: row.get(offset + 16)?,
        added_at: row.get(offset + 17)?,
        preview_url: row.get(offset + 18)?,
    })
}

pub fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS tracks (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            title TEXT NOT NULL,
            artist TEXT NOT NULL DEFAULT '',
            album TEXT NOT NULL DEFAULT '',
            album_artist TEXT NOT NULL DEFAULT '',
            genre TEXT NOT NULL DEFAULT '',
            duration_ms INTEGER NOT NULL DEFAULT 0,
            year INTEGER,
            track_no INTEGER,
            path TEXT,
            source_url TEXT,
            cover_file TEXT,
            remote_cover_url TEXT,
            bitrate INTEGER,
            sample_rate INTEGER,
            format TEXT,
            added_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            preview_url TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_tracks_path ON tracks(path) WHERE path IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_tracks_source ON tracks(source_url) WHERE source_url IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_tracks_provider ON tracks(provider);

        CREATE TABLE IF NOT EXISTS folders (
            path TEXT PRIMARY KEY,
            added_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS playlists (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS playlist_tracks (
            playlist_id TEXT NOT NULL,
            track_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            added_at INTEGER NOT NULL,
            PRIMARY KEY (playlist_id, track_id)
        );
        CREATE INDEX IF NOT EXISTS idx_playlist_tracks_track ON playlist_tracks(track_id);

        CREATE TABLE IF NOT EXISTS favorites (
            track_id TEXT PRIMARY KEY,
            added_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            track_id TEXT NOT NULL,
            played_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_history_played ON history(played_at DESC);

        CREATE TABLE IF NOT EXISTS lyrics_cache (
            track_id TEXT PRIMARY KEY,
            source TEXT NOT NULL,
            synced TEXT,
            plain TEXT,
            instrumental INTEGER NOT NULL DEFAULT 0,
            found INTEGER NOT NULL,
            fetched_at INTEGER NOT NULL
        );

        "#,
    )?;
    migrate(conn)
}

/// Обновляет базу, созданную предыдущими версиями приложения, и убирает
/// данные удалённого источника SoundCloud.
fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare("PRAGMA table_info(tracks)")?;
    let columns: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if !columns.iter().any(|name| name == "preview_url") {
        conn.execute("ALTER TABLE tracks ADD COLUMN preview_url TEXT", [])?;
    }

    let has_legacy: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM tracks WHERE provider = 'soundcloud')",
        [],
        |row| row.get(0),
    )?;
    if has_legacy {
        conn.execute_batch(
            r#"
            DELETE FROM playlist_tracks WHERE track_id IN (SELECT id FROM tracks WHERE provider = 'soundcloud');
            DELETE FROM favorites WHERE track_id IN (SELECT id FROM tracks WHERE provider = 'soundcloud');
            DELETE FROM history WHERE track_id IN (SELECT id FROM tracks WHERE provider = 'soundcloud');
            DELETE FROM lyrics_cache WHERE track_id IN (SELECT id FROM tracks WHERE provider = 'soundcloud');
            DELETE FROM tracks WHERE provider = 'soundcloud';
            "#,
        )?;
    }
    conn.execute_batch("PRAGMA user_version = 2;")?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Локальная библиотека
// ---------------------------------------------------------------------------

pub fn upsert_local_track(
    conn: &Connection,
    scanned: &ScannedTrack,
    cover_file: Option<&str>,
) -> rusqlite::Result<bool> {
    let existed: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1)",
        params![scanned.id],
        |row| row.get(0),
    )?;
    let now = now_ms();
    conn.execute(
        r#"
        INSERT INTO tracks (
            id, provider, title, artist, album, album_artist, genre, duration_ms,
            year, track_no, path, cover_file, bitrate, sample_rate, format, added_at, updated_at
        ) VALUES (?1, 'local', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            artist = excluded.artist,
            album = excluded.album,
            album_artist = excluded.album_artist,
            genre = excluded.genre,
            duration_ms = excluded.duration_ms,
            year = excluded.year,
            track_no = excluded.track_no,
            path = excluded.path,
            cover_file = excluded.cover_file,
            bitrate = excluded.bitrate,
            sample_rate = excluded.sample_rate,
            format = excluded.format,
            updated_at = excluded.updated_at
        "#,
        params![
            scanned.id,
            scanned.title,
            scanned.artist,
            scanned.album,
            scanned.album_artist,
            scanned.genre,
            scanned.duration_ms,
            scanned.year,
            scanned.track_no,
            scanned.path,
            cover_file,
            scanned.bitrate,
            scanned.sample_rate,
            scanned.format,
            now,
            now,
        ],
    )?;
    Ok(!existed)
}

#[cfg(test)]
pub fn all_tracks(conn: &Connection) -> rusqlite::Result<Vec<StoredTrack>> {
    let sql = format!(
        "SELECT {} FROM tracks ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, track_no, title COLLATE NOCASE",
        track_columns("")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| map_track(row, 0))?;
    rows.collect()
}

pub fn find_track(conn: &Connection, id: &str) -> rusqlite::Result<Option<StoredTrack>> {
    let sql = format!("SELECT {} FROM tracks WHERE id = ?1", track_columns(""));
    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt.query_map(params![id], |row| map_track(row, 0))?;
    match rows.next() {
        Some(row) => Ok(Some(row?)),
        None => Ok(None),
    }
}

/// Только локальные треки — то, что составляет офлайн-библиотеку.
/// Онлайн-треки попадают в таблицу `tracks` ради избранного, плейлистов и истории,
/// но в офлайн-библиотеке показываться не должны.
pub fn local_tracks(conn: &Connection) -> rusqlite::Result<Vec<StoredTrack>> {
    let sql = format!(
        "SELECT {} FROM tracks WHERE provider = 'local' ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, track_no, title COLLATE NOCASE",
        track_columns("")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| map_track(row, 0))?;
    rows.collect()
}

pub fn local_track_paths(conn: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare("SELECT id, path FROM tracks WHERE provider = 'local' AND path IS NOT NULL")?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
    rows.collect()
}

pub fn add_folder(conn: &Connection, path: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO folders (path, added_at) VALUES (?1, ?2)",
        params![path, now_ms()],
    )?;
    Ok(())
}

pub fn list_folder_paths(conn: &Connection) -> rusqlite::Result<Vec<(String, i64)>> {
    let mut stmt = conn.prepare("SELECT path, added_at FROM folders ORDER BY added_at")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

pub fn remove_folder_record(conn: &Connection, path: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM folders WHERE path = ?1", params![path])?;
    Ok(())
}

fn delete_track_refs(tx: &rusqlite::Transaction<'_>, id: &str) -> rusqlite::Result<()> {
    tx.execute("DELETE FROM playlist_tracks WHERE track_id = ?1", params![id])?;
    tx.execute("DELETE FROM favorites WHERE track_id = ?1", params![id])?;
    tx.execute("DELETE FROM history WHERE track_id = ?1", params![id])?;
    tx.execute("DELETE FROM lyrics_cache WHERE track_id = ?1", params![id])?;
    Ok(())
}

pub fn delete_tracks(conn: &mut Connection, ids: &[String]) -> rusqlite::Result<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let tx = conn.transaction()?;
    for id in ids {
        delete_track_refs(&tx, id)?;
        tx.execute("DELETE FROM tracks WHERE id = ?1", params![id])?;
    }
    tx.commit()
}

// ---------------------------------------------------------------------------
// Онлайн-треки (метаданные сохраняются при добавлении в избранное/плейлисты/историю)
// ---------------------------------------------------------------------------

pub fn upsert_remote_track(conn: &Connection, track: &Track) -> rusqlite::Result<StoredTrack> {
    let existing = find_track(conn, &track.id)?;
    let now = now_ms();
    let added_at = existing
        .as_ref()
        .map(|t| t.added_at)
        .unwrap_or(if track.added_at > 0 { track.added_at } else { now });
    conn.execute(
        r#"
        INSERT INTO tracks (
            id, provider, title, artist, album, album_artist, genre, duration_ms,
            year, track_no, path, source_url, cover_file, remote_cover_url, preview_url, bitrate, sample_rate, format, added_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, NULL, ?12, ?13, NULL, NULL, ?14, ?15, ?16)
        ON CONFLICT(id) DO UPDATE SET
            provider = excluded.provider,
            title = excluded.title,
            artist = excluded.artist,
            album = excluded.album,
            album_artist = excluded.album_artist,
            genre = excluded.genre,
            duration_ms = excluded.duration_ms,
            year = COALESCE(excluded.year, tracks.year),
            track_no = COALESCE(excluded.track_no, tracks.track_no),
            source_url = COALESCE(excluded.source_url, tracks.source_url),
            remote_cover_url = COALESCE(excluded.remote_cover_url, tracks.remote_cover_url),
            preview_url = COALESCE(excluded.preview_url, tracks.preview_url),
            format = COALESCE(excluded.format, tracks.format),
            updated_at = excluded.updated_at
        "#,
        params![
            track.id,
            track.provider,
            track.title,
            track.artist,
            track.album,
            track.album_artist,
            track.genre,
            track.duration_ms,
            track.year,
            track.track_no,
            track.source_url,
            track.cover_url,
            track.preview_url,
            track.format,
            added_at,
            now,
        ],
    )?;
    find_track(conn, &track.id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

// ---------------------------------------------------------------------------
// Избранное и история
// ---------------------------------------------------------------------------

pub fn set_favorite(conn: &Connection, track_id: &str, favorite: bool) -> rusqlite::Result<()> {
    if favorite {
        conn.execute(
            "INSERT OR REPLACE INTO favorites (track_id, added_at) VALUES (?1, ?2)",
            params![track_id, now_ms()],
        )?;
    } else {
        conn.execute("DELETE FROM favorites WHERE track_id = ?1", params![track_id])?;
    }
    Ok(())
}

pub fn list_favorites(conn: &Connection) -> rusqlite::Result<Vec<StoredTrack>> {
    let sql = format!(
        "SELECT {} FROM favorites f JOIN tracks t ON t.id = f.track_id ORDER BY f.added_at DESC, f.rowid DESC",
        track_columns("t.")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| map_track(row, 0))?;
    rows.collect()
}

pub fn add_history(conn: &Connection, track_id: &str, played_at: i64) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO history (track_id, played_at) VALUES (?1, ?2)",
        params![track_id, played_at],
    )?;
    conn.execute(
        "DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY played_at DESC, id DESC LIMIT 500)",
        [],
    )?;
    Ok(())
}

pub fn list_history(conn: &Connection, limit: i64) -> rusqlite::Result<Vec<(StoredTrack, i64)>> {
    let sql = format!(
        "SELECT {}, h.played_at FROM history h JOIN tracks t ON t.id = h.track_id ORDER BY h.played_at DESC, h.id DESC LIMIT ?1",
        track_columns("t.")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![limit], |row| {
        Ok((map_track(row, 0)?, row.get::<_, i64>(TRACK_COLUMN_COUNT)?))
    })?;
    rows.collect()
}

pub fn clear_history(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM history", [])?;
    Ok(())
}

pub fn history_entries(conn: &Connection, limit: i64, media: &MediaState) -> rusqlite::Result<Vec<HistoryEntry>> {
    Ok(list_history(conn, limit)?
        .into_iter()
        .map(|(track, played_at)| HistoryEntry {
            track: track.into_track(media),
            played_at,
        })
        .collect())
}

// ---------------------------------------------------------------------------
// Плейлисты
// ---------------------------------------------------------------------------

fn playlist_select_sql() -> String {
    "SELECT p.id, p.name, p.created_at, p.updated_at, \
     (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS track_count \
     FROM playlists p ORDER BY p.created_at DESC"
        .to_string()
}

fn map_playlist(row: &Row<'_>) -> rusqlite::Result<Playlist> {
    Ok(Playlist {
        id: row.get(0)?,
        name: row.get(1)?,
        created_at: row.get(2)?,
        updated_at: row.get(3)?,
        track_count: row.get(4)?,
    })
}

pub fn list_playlists(conn: &Connection) -> rusqlite::Result<Vec<Playlist>> {
    let sql = playlist_select_sql();
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_playlist)?;
    rows.collect()
}

pub fn get_playlist(conn: &Connection, id: &str) -> rusqlite::Result<Option<Playlist>> {
    let sql = "SELECT p.id, p.name, p.created_at, p.updated_at, \
               (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) \
               FROM playlists p WHERE p.id = ?1";
    let mut stmt = conn.prepare(sql)?;
    let mut rows = stmt.query_map(params![id], map_playlist)?;
    match rows.next() {
        Some(row) => Ok(Some(row?)),
        None => Ok(None),
    }
}

pub fn create_playlist(conn: &Connection, name: &str) -> rusqlite::Result<Playlist> {
    let now = now_ms();
    let seq = PLAYLIST_SEQ.fetch_add(1, Ordering::Relaxed);
    let seed = format!("{}-{}-{}-{}", now, std::process::id(), seq, name);
    let hash = crate::util::sha256_hex(seed.as_bytes());
    let id = format!("pl_{}", &hash[..12]);
    conn.execute(
        "INSERT INTO playlists (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, name, now, now],
    )?;
    Ok(Playlist {
        id,
        name: name.to_string(),
        created_at: now,
        updated_at: now,
        track_count: 0,
    })
}

pub fn rename_playlist(conn: &Connection, id: &str, name: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE playlists SET name = ?1, updated_at = ?2 WHERE id = ?3",
        params![name, now_ms(), id],
    )?;
    Ok(())
}

pub fn delete_playlist(conn: &mut Connection, id: &str) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", params![id])?;
    tx.execute("DELETE FROM playlists WHERE id = ?1", params![id])?;
    tx.commit()
}

pub fn playlist_tracks(conn: &Connection, playlist_id: &str) -> rusqlite::Result<Vec<StoredTrack>> {
    let sql = format!(
        "SELECT {} FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id WHERE pt.playlist_id = ?1 ORDER BY pt.position, pt.added_at",
        track_columns("t.")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![playlist_id], |row| map_track(row, 0))?;
    rows.collect()
}

pub fn add_to_playlist(conn: &Connection, playlist_id: &str, track_id: &str) -> rusqlite::Result<()> {
    let next_position: i64 = conn.query_row(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM playlist_tracks WHERE playlist_id = ?1",
        params![playlist_id],
        |row| row.get(0),
    )?;
    let now = now_ms();
    conn.execute(
        "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?1, ?2, ?3, ?4)",
        params![playlist_id, track_id, next_position, now],
    )?;
    conn.execute("UPDATE playlists SET updated_at = ?1 WHERE id = ?2", params![now, playlist_id])?;
    Ok(())
}

fn ordered_playlist_track_ids(conn: &Connection, playlist_id: &str) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position, added_at",
    )?;
    let rows = stmt.query_map(params![playlist_id], |row| row.get::<_, String>(0))?;
    rows.collect()
}

fn write_positions(tx: &rusqlite::Transaction<'_>, playlist_id: &str, ids: &[String]) -> rusqlite::Result<()> {
    for (index, id) in ids.iter().enumerate() {
        tx.execute(
            "UPDATE playlist_tracks SET position = ?1 WHERE playlist_id = ?2 AND track_id = ?3",
            params![index as i64, playlist_id, id],
        )?;
    }
    tx.execute(
        "UPDATE playlists SET updated_at = ?1 WHERE id = ?2",
        params![now_ms(), playlist_id],
    )?;
    Ok(())
}

pub fn remove_from_playlist(conn: &mut Connection, playlist_id: &str, track_id: &str) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "DELETE FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2",
        params![playlist_id, track_id],
    )?;
    let ids = ordered_playlist_track_ids(&tx, playlist_id)?;
    write_positions(&tx, playlist_id, &ids)?;
    tx.commit()
}

pub fn move_playlist_track(
    conn: &mut Connection,
    playlist_id: &str,
    track_id: &str,
    delta: i64,
) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    let mut ids = ordered_playlist_track_ids(&tx, playlist_id)?;
    if let Some(index) = ids.iter().position(|id| id == track_id) {
        let target = index as i64 + delta;
        if target >= 0 && (target as usize) < ids.len() {
            ids.swap(index, target as usize);
            write_positions(&tx, playlist_id, &ids)?;
        }
    }
    tx.commit()
}

// ---------------------------------------------------------------------------
// Кэш текстов песен
// ---------------------------------------------------------------------------

pub fn cached_lyrics(conn: &Connection, track_id: &str) -> rusqlite::Result<Option<(crate::models::LyricsResult, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT source, synced, plain, instrumental, found, fetched_at FROM lyrics_cache WHERE track_id = ?1",
    )?;
    let mut rows = stmt.query_map(params![track_id], |row| {
        let source: String = row.get(0)?;
        let synced: Option<String> = row.get(1)?;
        let plain: Option<String> = row.get(2)?;
        let instrumental: bool = row.get::<_, i64>(3)? != 0;
        let found: bool = row.get::<_, i64>(4)? != 0;
        let fetched_at: i64 = row.get(5)?;
        Ok((
            crate::models::LyricsResult {
                source,
                synced_lyrics: synced,
                plain_lyrics: plain,
                instrumental,
                found,
                cached: true,
            },
            fetched_at,
        ))
    })?;
    match rows.next() {
        Some(row) => Ok(Some(row?)),
        None => Ok(None),
    }
}

pub fn store_lyrics_cache(conn: &Connection, track_id: &str, result: &crate::models::LyricsResult) -> rusqlite::Result<()> {
    conn.execute(
        r#"
        INSERT INTO lyrics_cache (track_id, source, synced, plain, instrumental, found, fetched_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(track_id) DO UPDATE SET
            source = excluded.source,
            synced = excluded.synced,
            plain = excluded.plain,
            instrumental = excluded.instrumental,
            found = excluded.found,
            fetched_at = excluded.fetched_at
        "#,
        params![
            track_id,
            result.source,
            result.synced_lyrics,
            result.plain_lyrics,
            if result.instrumental { 1 } else { 0 },
            if result.found { 1 } else { 0 },
            now_ms(),
        ],
    )?;
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::*;

    fn memory_db() -> Connection {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        init(&conn).expect("init schema");
        conn
    }

    fn sample_local(id: &str, path: &str) -> ScannedTrack {
        ScannedTrack {
            id: id.to_string(),
            path: path.to_string(),
            title: format!("Трек {id}"),
            artist: "Исполнитель".to_string(),
            album: "Альбом".to_string(),
            album_artist: "Исполнитель".to_string(),
            genre: "Pop".to_string(),
            duration_ms: 180_000,
            year: Some(2024),
            track_no: Some(1),
            bitrate: Some(320_000),
            sample_rate: Some(44_100),
            format: "mp3".to_string(),
            cover_bytes: None,
            cover_ext: None,
        }
    }

    fn sample_remote(id: &str, provider: &str, url: &str) -> Track {
        Track {
            id: id.to_string(),
            provider: provider.to_string(),
            title: "Онлайн трек".to_string(),
            artist: "Автор".to_string(),
            album: String::new(),
            album_artist: String::new(),
            genre: String::new(),
            duration_ms: 200_000,
            year: None,
            track_no: None,
            source_url: Some(url.to_string()),
            cover_url: Some("https://example.test/cover.jpg".to_string()),
            preview_url: None,
            bitrate: None,
            format: Some("M4A".to_string()),
            added_at: 1_700_000_000_000,
        }
    }

    #[test]
    fn init_is_idempotent_and_creates_schema() {
        let conn = memory_db();
        init(&conn).expect("second init");
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('tracks','folders','playlists','favorites','history','lyrics_cache')", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 6);
        let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap();
        assert_eq!(version, 2);
    }

    #[test]
    fn init_migrates_legacy_soundcloud_rows_and_adds_preview_column() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE tracks (
                id TEXT PRIMARY KEY, provider TEXT NOT NULL, title TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT '', album TEXT NOT NULL DEFAULT '', album_artist TEXT NOT NULL DEFAULT '',
                genre TEXT NOT NULL DEFAULT '', duration_ms INTEGER NOT NULL DEFAULT 0, year INTEGER, track_no INTEGER,
                path TEXT, source_url TEXT, cover_file TEXT, remote_cover_url TEXT, bitrate INTEGER, sample_rate INTEGER,
                format TEXT, added_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE playlist_tracks (playlist_id TEXT NOT NULL, track_id TEXT NOT NULL, position INTEGER NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY (playlist_id, track_id));
            CREATE TABLE favorites (track_id TEXT PRIMARY KEY, added_at INTEGER NOT NULL);
            CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, track_id TEXT NOT NULL, played_at INTEGER NOT NULL);
            CREATE TABLE lyrics_cache (track_id TEXT PRIMARY KEY, source TEXT NOT NULL, synced TEXT, plain TEXT, instrumental INTEGER NOT NULL DEFAULT 0, found INTEGER NOT NULL, fetched_at INTEGER NOT NULL);
            INSERT INTO tracks (id, provider, title, artist, added_at, updated_at) VALUES ('sc-1', 'soundcloud', 'SC', 'A', 1, 1);
            INSERT INTO tracks (id, provider, title, artist, added_at, updated_at) VALUES ('yt-1', 'youtube', 'YT', 'B', 1, 1);
            INSERT INTO favorites VALUES ('sc-1', 1);
            INSERT INTO favorites VALUES ('yt-1', 1);
            INSERT INTO playlist_tracks VALUES ('pl', 'sc-1', 0, 1);
            INSERT INTO history (track_id, played_at) VALUES ('sc-1', 5);
            "#,
        )
        .unwrap();
        init(&conn).unwrap();
        let providers: Vec<String> = {
            let mut stmt = conn.prepare("SELECT provider FROM tracks").unwrap();
            let rows = stmt.query_map([], |row| row.get::<_, String>(0)).unwrap();
            rows.map(|r| r.unwrap()).collect()
        };
        assert_eq!(providers, vec!["youtube".to_string()]);
        let favorites: i64 = conn.query_row("SELECT COUNT(*) FROM favorites", [], |r| r.get(0)).unwrap();
        assert_eq!(favorites, 1);
        let history: i64 = conn.query_row("SELECT COUNT(*) FROM history", [], |r| r.get(0)).unwrap();
        assert_eq!(history, 0);
        let stored = find_track(&conn, "yt-1").unwrap().unwrap();
        assert!(stored.preview_url.is_none());
    }

    #[test]
    fn local_track_upsert_reports_new_then_updated_and_preserves_id() {
        let conn = memory_db();
        let first = sample_local("local-1", "C:\\Music\\one.mp3");
        assert!(upsert_local_track(&conn, &first, Some("cover.jpg")).unwrap());
        let mut second = first.clone();
        second.title = "Новое название".to_string();
        second.duration_ms = 200_000;
        assert!(!upsert_local_track(&conn, &second, None).unwrap());

        let tracks = all_tracks(&conn).unwrap();
        assert_eq!(tracks.len(), 1);
        let stored = find_track(&conn, "local-1").unwrap().unwrap();
        assert_eq!(stored.title, "Новое название");
        assert_eq!(stored.duration_ms, 200_000);
        assert_eq!(stored.path.as_deref(), Some("C:\\Music\\one.mp3"));
        assert_eq!(stored.bitrate, Some(320_000));
        assert_eq!(stored.format.as_deref(), Some("mp3"));
        assert!(stored.cover_file.is_none());
    }

    #[test]
    fn folders_are_added_once_and_removed() {
        let conn = memory_db();
        add_folder(&conn, "C:\\Music").unwrap();
        add_folder(&conn, "C:\\Music").unwrap();
        add_folder(&conn, "C:\\Other").unwrap();
        assert_eq!(list_folder_paths(&conn).unwrap().len(), 2);
        remove_folder_record(&conn, "C:\\Music").unwrap();
        let paths: Vec<String> = list_folder_paths(&conn).unwrap().into_iter().map(|(p, _)| p).collect();
        assert_eq!(paths, vec!["C:\\Other".to_string()]);
    }

    #[test]
    fn delete_tracks_removes_all_references() {
        let mut conn = memory_db();
        upsert_local_track(&conn, &sample_local("local-1", "C:\\Music\\one.mp3"), None).unwrap();
        upsert_local_track(&conn, &sample_local("local-2", "C:\\Music\\two.mp3"), None).unwrap();
        let pl = create_playlist(&conn, "Микс").unwrap();
        add_to_playlist(&conn, &pl.id, "local-1").unwrap();
        add_to_playlist(&conn, &pl.id, "local-2").unwrap();
        set_favorite(&conn, "local-1", true).unwrap();
        add_history(&conn, "local-1", 1000).unwrap();
        store_lyrics_cache(&conn, "local-1", &crate::models::LyricsResult {
            source: "lrclib".into(), synced_lyrics: None, plain_lyrics: Some("text".into()), instrumental: false, found: true, cached: false,
        }).unwrap();

        delete_tracks(&mut conn, &["local-1".to_string()]).unwrap();

        assert!(find_track(&conn, "local-1").unwrap().is_none());
        assert!(find_track(&conn, "local-2").unwrap().is_some());
        assert_eq!(list_favorites(&conn).unwrap().len(), 0);
        assert_eq!(list_history(&conn, 10).unwrap().len(), 0);
        assert!(cached_lyrics(&conn, "local-1").unwrap().is_none());
        let remaining = playlist_tracks(&conn, &pl.id).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "local-2");
        let playlist = get_playlist(&conn, &pl.id).unwrap().unwrap();
        assert_eq!(playlist.track_count, 1);

        delete_tracks(&mut conn, &[]).unwrap();
        assert_eq!(all_tracks(&conn).unwrap().len(), 1);
    }

    #[test]
    fn local_tracks_excludes_online_tracks_from_offline_library() {
        let conn = memory_db();
        let local = ScannedTrack {
            id: "local:one".to_string(),
            path: "C:\\Music\\one.mp3".to_string(),
            title: "Местная".to_string(),
            artist: "Исполнитель".to_string(),
            album: "Альбом".to_string(),
            album_artist: "Исполнитель".to_string(),
            genre: String::new(),
            duration_ms: 180_000,
            year: None,
            track_no: None,
            bitrate: None,
            sample_rate: None,
            format: "MP3".to_string(),
            cover_bytes: None,
            cover_ext: None,
        };
        upsert_local_track(&conn, &local, None).unwrap();
        upsert_remote_track(&conn, &sample_remote("youtube:abc", "youtube", "https://www.youtube.com/watch?v=abc")).unwrap();

        let local_only = local_tracks(&conn).unwrap();
        assert_eq!(local_only.len(), 1);
        assert_eq!(local_only[0].id, "local:one");
        assert_eq!(all_tracks(&conn).unwrap().len(), 2);
    }

    #[test]
    fn remote_track_upsert_keeps_added_at_and_fills_missing_fields() {
        let conn = memory_db();
        let mut track = sample_remote("youtube:abc", "youtube", "https://www.youtube.com/watch?v=abc");
        let stored = upsert_remote_track(&conn, &track).unwrap();
        assert_eq!(stored.added_at, 1_700_000_000_000);
        assert_eq!(stored.remote_cover_url.as_deref(), Some("https://example.test/cover.jpg"));
        assert!(stored.path.is_none());

        track.title = "Обновлённое название".to_string();
        track.added_at = 1_900_000_000_000;
        track.cover_url = None;
        track.format = None;
        track.year = Some(2020);
        let updated = upsert_remote_track(&conn, &track).unwrap();
        assert_eq!(updated.title, "Обновлённое название");
        assert_eq!(updated.added_at, 1_700_000_000_000);
        assert_eq!(updated.year, Some(2020));
        // COALESCE сохраняет прежние необязательные поля, если новые пустые.
        assert_eq!(updated.remote_cover_url.as_deref(), Some("https://example.test/cover.jpg"));
        assert_eq!(updated.format.as_deref(), Some("M4A"));
    }

    #[test]
    fn favorites_order_and_toggle() {
        let conn = memory_db();
        upsert_remote_track(&conn, &sample_remote("youtube:a", "youtube", "https://www.youtube.com/watch?v=a")).unwrap();
        upsert_remote_track(&conn, &sample_remote("youtube:b", "youtube", "https://www.youtube.com/watch?v=b")).unwrap();
        set_favorite(&conn, "youtube:a", true).unwrap();
        set_favorite(&conn, "youtube:b", true).unwrap();
        let favorites = list_favorites(&conn).unwrap();
        assert_eq!(favorites.len(), 2);
        assert_eq!(favorites[0].id, "youtube:b");
        set_favorite(&conn, "youtube:b", false).unwrap();
        set_favorite(&conn, "youtube:b", false).unwrap();
        let favorites = list_favorites(&conn).unwrap();
        assert_eq!(favorites.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), vec!["youtube:a"]);
    }

    #[test]
    fn history_newest_first_limit_and_clear() {
        let conn = memory_db();
        upsert_remote_track(&conn, &sample_remote("youtube:a", "youtube", "https://www.youtube.com/watch?v=a")).unwrap();
        upsert_remote_track(&conn, &sample_remote("youtube:b", "youtube", "https://www.youtube.com/watch?v=b")).unwrap();
        add_history(&conn, "youtube:a", 100).unwrap();
        add_history(&conn, "youtube:b", 200).unwrap();
        add_history(&conn, "youtube:a", 300).unwrap();
        let history = list_history(&conn, 2).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].0.id, "youtube:a");
        assert_eq!(history[0].1, 300);
        assert_eq!(history[1].0.id, "youtube:b");
        clear_history(&conn).unwrap();
        assert!(list_history(&conn, 10).unwrap().is_empty());
    }

    #[test]
    fn playlist_lifecycle_ordering_and_duplicates() {
        let mut conn = memory_db();
        for (id, path) in [("local-a", "C:\\Music\\a.mp3"), ("local-b", "C:\\Music\\b.mp3"), ("local-c", "C:\\Music\\c.mp3")] {
            upsert_local_track(&conn, &sample_local(id, path), None).unwrap();
        }
        let playlist = create_playlist(&conn, "Дорога").unwrap();
        assert_eq!(playlist.track_count, 0);
        let duplicate_name = create_playlist(&conn, "Дорога").unwrap();
        assert_ne!(playlist.id, duplicate_name.id, "id должен быть уникальным даже в одну миллисекунду");

        add_to_playlist(&conn, &playlist.id, "local-a").unwrap();
        add_to_playlist(&conn, &playlist.id, "local-b").unwrap();
        add_to_playlist(&conn, &playlist.id, "local-c").unwrap();
        add_to_playlist(&conn, &playlist.id, "local-b").unwrap(); // дубликат игнорируется
        let ids = |c: &Connection| -> Vec<String> {
            playlist_tracks(c, &playlist.id).unwrap().into_iter().map(|t| t.id).collect()
        };
        assert_eq!(ids(&conn), vec!["local-a", "local-b", "local-c"]);

        move_playlist_track(&mut conn, &playlist.id, "local-c", -1).unwrap();
        assert_eq!(ids(&conn), vec!["local-a", "local-c", "local-b"]);
        move_playlist_track(&mut conn, &playlist.id, "local-a", 2).unwrap();
        assert_eq!(ids(&conn), vec!["local-b", "local-c", "local-a"]);
        // Выход за границы — no-op.
        move_playlist_track(&mut conn, &playlist.id, "local-a", 5).unwrap();
        assert_eq!(ids(&conn), vec!["local-b", "local-c", "local-a"]);
        move_playlist_track(&mut conn, &playlist.id, "local-c", -1).unwrap();
        assert_eq!(ids(&conn), vec!["local-c", "local-b", "local-a"]);
        move_playlist_track(&mut conn, &playlist.id, "нет-такого", 1).unwrap();

        remove_from_playlist(&mut conn, &playlist.id, "local-b").unwrap();
        assert_eq!(ids(&conn), vec!["local-c", "local-a"]);
        add_to_playlist(&conn, &playlist.id, "local-b").unwrap();
        assert_eq!(ids(&conn), vec!["local-c", "local-a", "local-b"]);
        let playlist = get_playlist(&conn, &playlist.id).unwrap().unwrap();
        assert_eq!(playlist.track_count, 3);

        rename_playlist(&conn, &playlist.id, "Новое имя").unwrap();
        let playlists = list_playlists(&conn).unwrap();
        assert!(playlists.iter().any(|p| p.name == "Новое имя" && p.track_count == 3));

        delete_playlist(&mut conn, &playlist.id).unwrap();
        assert!(get_playlist(&conn, &playlist.id).unwrap().is_none());
        assert!(playlist_tracks(&conn, &playlist.id).unwrap().is_empty());
        assert!(list_playlists(&conn).unwrap().iter().all(|p| p.id != playlist.id));
    }

    #[test]
    fn lyrics_cache_roundtrip() {
        let conn = memory_db();
        assert!(cached_lyrics(&conn, "track-1").unwrap().is_none());
        let miss = crate::models::LyricsResult {
            source: "none".into(),
            synced_lyrics: None,
            plain_lyrics: None,
            instrumental: false,
            found: false,
            cached: false,
        };
        store_lyrics_cache(&conn, "track-1", &miss).unwrap();
        let (cached, _) = cached_lyrics(&conn, "track-1").unwrap().unwrap();
        assert!(!cached.found);
        assert!(cached.cached);

        let hit = crate::models::LyricsResult {
            source: "lrclib".into(),
            synced_lyrics: Some("[00:01.00]Строка".into()),
            plain_lyrics: Some("Строка".into()),
            instrumental: false,
            found: true,
            cached: false,
        };
        store_lyrics_cache(&conn, "track-1", &hit).unwrap();
        let (cached, _) = cached_lyrics(&conn, "track-1").unwrap().unwrap();
        assert_eq!(cached.source, "lrclib");
        assert_eq!(cached.synced_lyrics.as_deref(), Some("[00:01.00]Строка"));
        assert_eq!(cached.plain_lyrics.as_deref(), Some("Строка"));
        assert!(cached.found && cached.cached && !cached.instrumental);
    }
}
