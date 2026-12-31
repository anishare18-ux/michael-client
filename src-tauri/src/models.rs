use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub provider: String,
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub album_artist: String,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub duration_ms: i64,
    #[serde(default)]
    pub year: Option<i64>,
    #[serde(default)]
    pub track_no: Option<i64>,
    #[serde(default)]
    pub source_url: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
    /// Прямая ссылка на 30-секундное превью (Spotify отдаёт её не для всех треков).
    #[serde(default)]
    pub preview_url: Option<String>,
    #[serde(default)]
    pub bitrate: Option<i64>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub added_at: i64,
}

/// Метаданные локального файла, полученные из тегов.
#[derive(Debug, Clone)]
pub struct ScannedTrack {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub genre: String,
    pub duration_ms: i64,
    pub year: Option<i64>,
    pub track_no: Option<i64>,
    pub bitrate: Option<i64>,
    pub sample_rate: Option<i64>,
    pub format: String,
    pub cover_bytes: Option<Vec<u8>>,
    pub cover_ext: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub path: String,
    pub added_at: i64,
    pub track_count: i64,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub added: i64,
    pub updated: i64,
    pub removed: i64,
    pub skipped: i64,
    pub total: i64,
}

impl ScanReport {
    pub fn merge(&mut self, other: ScanReport) {
        self.added += other.added;
        self.updated += other.updated;
        self.removed += other.removed;
        self.skipped += other.skipped;
        self.total += other.total;
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub track_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub track: Track,
    pub played_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamInfo {
    pub url: String,
    pub kind: String,
    pub provider: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    pub source: String,
    pub synced_lyrics: Option<String>,
    pub plain_lyrics: Option<String>,
    pub instrumental: bool,
    pub found: bool,
    pub cached: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub ytdlp_available: bool,
    pub ytdlp_version: Option<String>,
    pub media_port: u16,
    pub data_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBinding {
    pub action: String,
    pub accelerator: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingInfo {
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub cover_url: Option<String>,
    #[serde(default)]
    pub duration_ms: i64,
    #[serde(default)]
    pub playing: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameModeEvent {
    pub active: bool,
    pub process: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniModeState {
    pub enabled: bool,
}

/// Состояние мини-плеера после переключения горячей клавишей:
/// `mini` — окно находится в компактном режиме, `visible` — показано на экране.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniPlayerState {
    pub mini: bool,
    pub visible: bool,
}

// ---------------------------------------------------------------------------
// Spotify (каталог, поиск, профиль)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyStatus {
    pub connected: bool,
    pub client_id: Option<String>,
    pub display_name: Option<String>,
    pub product: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyArtist {
    pub id: String,
    pub name: String,
    pub image_url: Option<String>,
    pub genres: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyAlbum {
    pub id: String,
    pub name: String,
    pub artists: String,
    pub cover_url: Option<String>,
    pub release_date: String,
    pub total_tracks: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyPlaylist {
    pub id: String,
    pub name: String,
    pub owner: String,
    pub cover_url: Option<String>,
    pub track_count: i64,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SpotifySearchTotals {
    pub tracks: u32,
    pub artists: u32,
    pub albums: u32,
    pub playlists: u32,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SpotifySearchResult {
    pub tracks: Vec<Track>,
    pub artists: Vec<SpotifyArtist>,
    pub albums: Vec<SpotifyAlbum>,
    pub playlists: Vec<SpotifyPlaylist>,
    /// Общее число совпадений по каждому типу (поле `total` из ответа Spotify).
    pub totals: SpotifySearchTotals,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyArtistDetail {
    pub artist: SpotifyArtist,
    pub albums: Vec<SpotifyAlbum>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyAlbumDetail {
    pub album: SpotifyAlbum,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyPlaylistDetail {
    pub playlist: SpotifyPlaylist,
    pub tracks: Vec<Track>,
}

/// Файл обоев или текстуры, скопированный в папку данных приложения.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedAsset {
    /// Виртуальная ссылка вида `asset://<файл>` — не зависит от случайного порта медиасервера.
    pub url: String,
    pub name: String,
    /// `image` или `video`.
    pub kind: String,
}

/// Итог загрузки файлов в офлайн-библиотеку.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OfflineImportReport {
    pub added: i64,
    pub existing: i64,
    pub skipped: i64,
    pub errors: Vec<String>,
}

/// Итог скачивания трека из онлайн-поиска в офлайн-библиотеку.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineDownloadResult {
    /// `true`, если добавлена новая копия; `false`, если такой файл уже был в офлайн-библиотеке.
    pub added: bool,
    pub title: String,
    pub artist: String,
    pub bytes: u64,
}

/// Итог удаления локального трека из библиотеки.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveLocalTrackResult {
    /// `true`, если файл лежал в папке офлайн-библиотеки и был удалён с диска.
    pub deleted_file: bool,
}
