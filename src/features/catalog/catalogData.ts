export type CatalogTab = "overview" | "tops" | "genres" | "search";
export type SearchSource = "youtube" | "spotify";
export type SpotifyTypeFilter = "all" | "tracks" | "albums" | "artists" | "playlists";
export type SpotifyRange = "short_term" | "medium_term" | "long_term";
export type PersonalSection = "top" | "saved" | "recent" | "playlists";

export interface YouTubeCollection {
  id: string;
  title: string;
  subtitle: string;
  query: string;
  tone: string;
}

/** Тематические подборки YouTube: это запросы к поиску YouTube, а не официальные чарты. */
export const YOUTUBE_COLLECTIONS: YouTubeCollection[] = [
  {
    id: "ru-hits",
    title: "Русские хиты",
    subtitle: "Свежие и любимые песни на русском",
    query: "русские песни 2026 официальный клип",
    tone: "sunset",
  },
  {
    id: "world-hits",
    title: "Мировые хиты",
    subtitle: "Популярные песни со всего мира",
    query: "global pop hits official music video 2026",
    tone: "aurora",
  },
  {
    id: "rap",
    title: "Рэп и хип-хоп",
    subtitle: "Биты, флоу и свежие релизы",
    query: "русский рэп 2026 официальный клип",
    tone: "neon",
  },
  {
    id: "rock",
    title: "Рок и метал",
    subtitle: "Классика и современные группы",
    query: "rock songs official music video 2026",
    tone: "ember",
  },
  {
    id: "electronic",
    title: "Электроника и танцы",
    subtitle: "House, techno, synthwave и клубные миксы",
    query: "electronic songs official audio 2026",
    tone: "ocean",
  },
  {
    id: "lofi",
    title: "Lo-Fi для работы",
    subtitle: "Спокойный фон для учёбы и кода",
    query: "lofi songs official audio",
    tone: "violet",
  },
  {
    id: "jazz",
    title: "Джаз и соул",
    subtitle: "Тёплые вечера и живой звук",
    query: "jazz songs official audio",
    tone: "amber",
  },
  {
    id: "indie",
    title: "Инди и альтернатива",
    subtitle: "Независимые исполнители и гитарный саунд",
    query: "indie songs official music video 2026",
    tone: "mint",
  },
];

export interface GenreInfo {
  id: string;
  name: string;
  tag: string;
  ytQuery: string;
  description: string;
  tone: string;
}

export const GENRES: GenreInfo[] = [
  { id: "pop", name: "Поп", tag: "pop", ytQuery: "pop songs official music video 2026", description: "Яркие мелодии и большие припевы", tone: "sunset" },
  { id: "hiphop", name: "Хип-хоп", tag: "hip-hop", ytQuery: "hip hop songs official music video 2026", description: "Ритм, биты и речитатив", tone: "neon" },
  { id: "rock", name: "Рок", tag: "rock", ytQuery: "rock songs official music video", description: "Гитары, драйв и энергия", tone: "ember" },
  { id: "electronic", name: "Электроника", tag: "electronic", ytQuery: "electronic songs official audio", description: "Синтезаторы и танцевальный ритм", tone: "ocean" },
  { id: "indie", name: "Инди", tag: "indie", ytQuery: "indie songs official music video", description: "Свободный звук независимых артистов", tone: "mint" },
  { id: "rnb", name: "R&B и соул", tag: "r-n-b", ytQuery: "r&b songs official music video", description: "Мягкий грув и чувственный вокал", tone: "violet" },
  { id: "jazz", name: "Джаз", tag: "jazz", ytQuery: "jazz songs official audio", description: "Импровизация и тёплое звучание", tone: "amber" },
  { id: "classical", name: "Классика", tag: "classical", ytQuery: "classical music official recording", description: "Симфонии и камерные произведения", tone: "ivory" },
  { id: "metal", name: "Метал", tag: "metal", ytQuery: "metal songs official music video", description: "Тяжёлые риффы и мощный саунд", tone: "graphite" },
  { id: "latin", name: "Латина", tag: "latin", ytQuery: "latin songs official music video", description: "Зажигательные ритмы и летнее настроение", tone: "mango" },
  { id: "reggae", name: "Регги", tag: "reggae", ytQuery: "reggae songs official music video", description: "Расслабленный ритм и позитив", tone: "lime" },
  { id: "lofi", name: "Lo-Fi", tag: "lofi", ytQuery: "lofi songs official audio", description: "Спокойные инструментальные биты", tone: "dusk" },
];

export const SPOTIFY_RANGES: { id: SpotifyRange; label: string; hint: string }[] = [
  { id: "short_term", label: "4 недели", hint: "Примерно за последний месяц" },
  { id: "medium_term", label: "6 месяцев", hint: "Полугодовой срез вкусов" },
  { id: "long_term", label: "Год", hint: "Самое любимое за долгое время" },
];

export const PERSONAL_SECTIONS: { id: PersonalSection; label: string }[] = [
  { id: "top", label: "Топ треков" },
  { id: "saved", label: "Сохранённые" },
  { id: "recent", label: "Недавно прослушанные" },
  { id: "playlists", label: "Плейлисты" },
];

export const SPOTIFY_TYPE_FILTERS: { id: SpotifyTypeFilter; label: string }[] = [
  { id: "all", label: "Всё" },
  { id: "tracks", label: "Треки" },
  { id: "albums", label: "Альбомы" },
  { id: "artists", label: "Исполнители" },
  { id: "playlists", label: "Плейлисты" },
];

export function spotifyTypesParam(filter: SpotifyTypeFilter): string {
  switch (filter) {
    case "tracks":
      return "track";
    case "albums":
      return "album";
    case "artists":
      return "artist";
    case "playlists":
      return "playlist";
    case "all":
    default:
      return "track,artist,album,playlist";
  }
}

export function spotifyGenreQuery(tag: string): string {
  return `genre:"${tag}"`;
}
