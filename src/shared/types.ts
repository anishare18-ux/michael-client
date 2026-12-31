export type ProviderId = "local" | "youtube" | "spotify";

export interface Track {
  id: string;
  provider: ProviderId;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  durationMs: number;
  year: number | null;
  trackNo: number | null;
  sourceUrl: string | null;
  coverUrl: string | null;
  /** Прямая ссылка на 30-секундное превью Spotify (обычно отсутствует). */
  previewUrl?: string | null;
  bitrate: number | null;
  format: string | null;
  addedAt: number;
}

export interface Folder {
  path: string;
  addedAt: number;
  trackCount: number;
}

export interface ScanReport {
  added: number;
  updated: number;
  removed: number;
  skipped: number;
  total: number;
}

export interface OfflineImportReport {
  added: number;
  existing: number;
  skipped: number;
  errors: string[];
}

export interface OfflineDownloadResult {
  added: boolean;
  title: string;
  artist: string;
  bytes: number;
}

export interface RemoveLocalTrackResult {
  deletedFile: boolean;
}

export interface Playlist {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  trackCount: number;
}

export interface HistoryEntry {
  track: Track;
  playedAt: number;
}

export type StreamKind = "direct" | "preview" | "external";

export interface StreamInfo {
  url: string;
  kind: StreamKind;
  provider: ProviderId;
}

export interface LyricsResult {
  source: "lrc" | "lrclib" | "none";
  syncedLyrics: string | null;
  plainLyrics: string | null;
  instrumental: boolean;
  found: boolean;
  cached: boolean;
}

export interface AppInfo {
  version: string;
  ytdlpAvailable: boolean;
  ytdlpVersion: string | null;
  mediaPort: number;
  dataDir: string;
}

export interface GameModeEvent {
  active: boolean;
  process: string | null;
}

export interface HotkeyBinding {
  action: string;
  accelerator: string;
}

export interface NowPlayingInfo {
  title: string;
  artist: string;
  album: string;
  coverUrl: string | null;
  durationMs: number;
  playing: boolean;
}

export interface MiniPlayerState {
  mini: boolean;
  visible: boolean;
}

export type RepeatMode = "off" | "all" | "one";

// ---------------------------------------------------------------------------
// Spotify (каталог, поиск, личные подборки)
// ---------------------------------------------------------------------------

export interface SpotifyStatus {
  connected: boolean;
  clientId: string | null;
  displayName: string | null;
  product: string | null;
}

export interface SpotifyArtist {
  id: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
}

export interface SpotifyAlbum {
  id: string;
  name: string;
  artists: string;
  coverUrl: string | null;
  releaseDate: string;
  totalTracks: number;
}

export interface SpotifyPlaylist {
  id: string;
  name: string;
  owner: string;
  coverUrl: string | null;
  trackCount: number;
}

/** Общее число совпадений Spotify по каждому типу (поле total из ответа /search). */
export interface SpotifySearchTotals {
  tracks: number;
  artists: number;
  albums: number;
  playlists: number;
}

export interface SpotifySearchResult {
  tracks: Track[];
  artists: SpotifyArtist[];
  albums: SpotifyAlbum[];
  playlists: SpotifyPlaylist[];
  totals: SpotifySearchTotals;
}

export interface SpotifyArtistDetail {
  artist: SpotifyArtist;
  albums: SpotifyAlbum[];
}

export interface SpotifyAlbumDetail {
  album: SpotifyAlbum;
  tracks: Track[];
}

export interface SpotifyPlaylistDetail {
  playlist: SpotifyPlaylist;
  tracks: Track[];
}

/** Файл обоев или текстуры, скопированный в папку данных приложения. */
export interface ImportedAsset {
  /** Виртуальная ссылка `asset://<файл>` — преобразуется в URL медиасервера. */
  url: string;
  name: string;
  kind: "image" | "video";
}
