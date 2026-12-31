import { errorMessage, invokeCommand } from "../../shared/ipc";
import type { StreamInfo, Track } from "../../shared/types";
import { fallbackQueries, pickYouTubeFallback } from "../catalog/youtubeFallback";
import { useLibraryStore } from "../library/libraryStore";
import { useSettingsStore } from "../settings/settingsStore";
import { extractPaletteFromUrl } from "../themes/palette";
import { usePlayerStore } from "./playerStore";
import { useUiStore } from "./uiStore";
import { supportsAudioOutputSelection, type HTMLAudioWithSinkId } from "./micBroadcast";

export interface AudioLevels {
  bass: number;
  mid: number;
  treble: number;
  level: number;
}

type AudioWithWebkit = typeof window & { webkitAudioContext?: typeof AudioContext };

/**
 * Управляет воспроизведением. Локальные файлы идут через отдельный <audio> с CORS
 * (нужен для анализатора), онлайн-потоки (YouTube через yt-dlp, превью Spotify) —
 * через второй <audio> без CORS-требований.
 */
export class PlayerController {
  private localAudio: HTMLAudioElement | null = null;
  private remoteAudio: HTMLAudioElement | null = null;
  private micAudio: HTMLAudioWithSinkId | null = null;
  private micBoundDeviceId = "";
  private active: HTMLAudioElement | null = null;
  private loadSeq = 0;
  private paletteSeq = 0;
  private allowExternalForCurrent = true;
  private historyAdded = false;

  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private graphEnabled = false;
  private graphAttempting = false;

  private shuffleBag: number[] = [];
  private shuffleExhausted = false;

  constructor() {
    const settings = useSettingsStore.getState();
    usePlayerStore.setState({ volume: settings.volume, muted: settings.muted });
    if (typeof Audio !== "undefined") {
      this.setupAudio();
    }
  }

  private setupAudio(): void {
    const local = new Audio();
    local.preload = "auto";
    local.crossOrigin = "anonymous";
    const remote = new Audio();
    remote.preload = "auto";
    const mic = new Audio() as HTMLAudioWithSinkId;
    mic.preload = "auto";

    this.localAudio = local;
    this.remoteAudio = remote;
    this.micAudio = mic;
    this.bindAudio(local);
    this.bindAudio(remote);
    this.applyVolume();
    void this.syncMicSink();

    if (typeof window !== "undefined") {
      const enable = () => {
        void this.enableAudioGraph();
      };
      window.addEventListener("pointerdown", enable, { capture: true, passive: true });
      window.addEventListener("keydown", enable, { capture: true });
    }
  }

  private bindAudio(el: HTMLAudioElement): void {
    el.addEventListener("timeupdate", () => {
      if (this.active !== el) return;
      usePlayerStore.setState({ positionMs: Math.max(0, Math.round(el.currentTime * 1000)) });
      this.syncMicDrift(el);
    });

    const updateDuration = () => {
      if (this.active !== el) return;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        usePlayerStore.setState({ durationMs: Math.round(el.duration * 1000) });
      }
    };
    el.addEventListener("loadedmetadata", updateDuration);
    el.addEventListener("durationchange", updateDuration);

    el.addEventListener("play", () => this.onPlaying(el));
    el.addEventListener("playing", () => this.onPlaying(el));

    el.addEventListener("pause", () => {
      if (this.active !== el) return;
      if (this.micAudio && !this.micAudio.paused) {
        try {
          this.micAudio.pause();
        } catch {
          /* noop */
        }
      }
      if (usePlayerStore.getState().isPlaying) {
        usePlayerStore.setState({ isPlaying: false });
      }
    });

    el.addEventListener("waiting", () => {
      if (this.active !== el) return;
      if (usePlayerStore.getState().isPlaying) usePlayerStore.setState({ isLoading: true });
    });

    el.addEventListener("canplay", () => {
      if (this.active !== el) return;
      usePlayerStore.setState({ isLoading: false });
    });

    el.addEventListener("ended", () => {
      if (this.active !== el) return;
      void this.handleEnded();
    });

    el.addEventListener("error", () => {
      if (this.active !== el) return;
      void this.handlePlaybackError(this.describeAudioError(el));
    });
  }

  /**
   * Ошибка воспроизведения. Для 30-секундного превью Spotify (ссылки на превью часто
   * устаревают или не отдаются CDN) не показываем тупиковую ошибку, а автоматически
   * переходим к законному запасному пути: ищем публичную версию на YouTube и,
   * если её нет, открываем трек в Spotify (по явному нажатию).
   */
  private async handlePlaybackError(message: string): Promise<void> {
    const track = usePlayerStore.getState().current;
    if (!track || track.provider !== "spotify") {
      this.failPlayback(message);
      return;
    }
    const seq = this.loadSeq;
    const allowExternal = this.allowExternalForCurrent;
    this.stopCurrent();
    usePlayerStore.setState({ isLoading: true, isPlaying: false, positionMs: 0, error: null });
    useUiStore.getState().toast("Превью Spotify не загрузилось — ищем версию на YouTube.", "info");
    const fallback = await this.findYouTubeFallback(track, seq);
    if (seq !== this.loadSeq) return;
    if (fallback) {
      useUiStore.getState().toast(`Включаем версию «${fallback.title}» с YouTube.`, "info");
      await this.loadTrack(fallback, true, false);
      return;
    }
    await this.openSpotifyFallback(track, allowExternal, seq);
  }

  /** Открывает трек в Spotify, если запасная версия на YouTube не нашлась. */
  private async openSpotifyFallback(track: Track, allowExternal: boolean, seq: number): Promise<void> {
    if (seq !== this.loadSeq) return;
    if (!allowExternal) {
      usePlayerStore.setState({
        isLoading: false,
        isPlaying: false,
        error:
          "Spotify не отдаёт полный поток, а версия на YouTube не нашлась. Нажмите на трек, чтобы открыть его в Spotify.",
      });
      return;
    }
    const url =
      track.sourceUrl && track.sourceUrl.startsWith("https://open.spotify.com/")
        ? track.sourceUrl
        : `https://open.spotify.com/track/${track.id.replace(/^spotify:/, "")}`;
    usePlayerStore.setState({ isLoading: false, isPlaying: false, error: null });
    try {
      await invokeCommand("open_external", { url });
      useUiStore
        .getState()
        .toast(`Не удалось найти «${track.title}» на YouTube — трек открыт в Spotify.`, "info");
    } catch (error) {
      this.failPlayback(errorMessage(error));
    }
  }

  private describeAudioError(el: HTMLAudioElement): string {
    const code = el.error?.code;
    const track = usePlayerStore.getState().current;
    if (track && track.provider !== "local") {
      if (code === 2) return "Нет связи с источником потока. Проверьте подключение и попробуйте снова.";
      if (code === 3) return "Источник вернул повреждённый поток. Попробуйте открыть трек заново.";
      return "Не удалось воспроизвести онлайн-поток. Ссылка могла устареть — запустите трек ещё раз.";
    }
    switch (code) {
      case 1:
        return "Загрузка трека была прервана.";
      case 2:
        return "Не удалось прочитать файл. Возможно, он перемещён или удалён.";
      case 3:
        return "Файл повреждён или имеет неподдерживаемый кодек.";
      case 4:
        return "Формат файла не поддерживается встроенным движком.";
      default:
        return "Не удалось воспроизвести трек.";
    }
  }

  private onPlaying(el: HTMLAudioElement): void {
    if (this.active !== el) return;
    usePlayerStore.setState({ isPlaying: true, isLoading: false, error: null });
    if (!this.historyAdded) {
      this.historyAdded = true;
      const track = usePlayerStore.getState().current;
      if (track) {
        void invokeCommand("add_history", { track })
          .then(() => useLibraryStore.getState().refreshHistory())
          .catch(() => {
            /* история не критична для воспроизведения */
          });
      }
    }
  }

  private failPlayback(message: string): void {
    if (this.active) {
      try {
        this.active.pause();
      } catch {
        /* noop */
      }
    }
    this.active = null;
    usePlayerStore.setState({ isLoading: false, isPlaying: false, error: message });
    useUiStore.getState().toast(message, "error");
  }

  private stopCurrent(): void {
    this.active = null;
    for (const el of [this.localAudio, this.remoteAudio, this.micAudio]) {
      if (!el) continue;
      try {
        el.pause();
        el.removeAttribute("src");
        el.load();
      } catch {
        /* noop */
      }
    }
    usePlayerStore.setState({ micActive: false });
  }

  private applyVolume(): void {
    const { volume, muted, micEnabled, micDeviceId, micVolume, micMuted, micMonitor } =
      useSettingsStore.getState();
    const effectiveMainMuted = muted || (micEnabled && Boolean(micDeviceId) && !micMonitor);
    for (const el of [this.localAudio, this.remoteAudio]) {
      if (el) {
        el.volume = Math.min(1, Math.max(0, volume));
        el.muted = effectiveMainMuted;
      }
    }
    if (this.micAudio) {
      this.micAudio.volume = Math.min(1, Math.max(0, micVolume));
      this.micAudio.muted = !micEnabled || micMuted || !micDeviceId;
    }
    usePlayerStore.setState({ volume, muted });
  }

  // -------------------------------------------------------------------------
  // Трансляция музыки в виртуальный микрофон (второй синхронный <audio>)
  // -------------------------------------------------------------------------

  private async syncMicSink(): Promise<boolean> {
    const mic = this.micAudio;
    const { micEnabled, micDeviceId } = useSettingsStore.getState();
    if (!mic) return false;
    if (!micEnabled || !micDeviceId) {
      usePlayerStore.setState({ micActive: false, micError: null });
      return false;
    }
    if (!supportsAudioOutputSelection() || typeof mic.setSinkId !== "function") {
      usePlayerStore.setState({
        micActive: false,
        micError: "Текущий движок не поддерживает выбор устройства вывода (setSinkId).",
      });
      return false;
    }
    if (this.micBoundDeviceId === micDeviceId) {
      usePlayerStore.setState({ micError: null });
      return true;
    }
    try {
      await mic.setSinkId(micDeviceId);
      this.micBoundDeviceId = micDeviceId;
      usePlayerStore.setState({ micError: null });
      return true;
    } catch (error) {
      this.micBoundDeviceId = "";
      usePlayerStore.setState({
        micActive: false,
        micError: `Не удалось подключить устройство вывода: ${errorMessage(error)}`,
      });
      return false;
    }
  }

  private syncMicDrift(active: HTMLAudioElement): void {
    const mic = this.micAudio;
    const { micEnabled, micDeviceId } = useSettingsStore.getState();
    if (!mic || !micEnabled || !micDeviceId || mic.paused || active.paused) return;
    if (!Number.isFinite(active.currentTime) || !Number.isFinite(mic.currentTime)) return;
    const drift = Math.abs(mic.currentTime - active.currentTime);
    if (drift > 0.25) {
      try {
        mic.currentTime = active.currentTime;
      } catch {
        /* поток ещё не готов к перемотке */
      }
    }
  }

  private loadMicForActive(): void {
    const mic = this.micAudio;
    const active = this.active;
    const { micEnabled, micDeviceId } = useSettingsStore.getState();
    if (!mic) return;
    const activeSrc = active?.currentSrc || active?.src || "";
    if (!micEnabled || !micDeviceId || !active || !activeSrc) {
      try {
        mic.pause();
        mic.removeAttribute("src");
        mic.load();
      } catch {
        /* noop */
      }
      usePlayerStore.setState({ micActive: false });
      return;
    }
    if (mic.src !== activeSrc) {
      mic.src = activeSrc;
      mic.load();
    }
  }

  private async startMicPlayback(seq?: number): Promise<void> {
    const mic = this.micAudio;
    const active = this.active;
    const { micEnabled, micDeviceId } = useSettingsStore.getState();
    if (!mic || !active || !micEnabled || !micDeviceId) {
      usePlayerStore.setState({ micActive: false });
      return;
    }
    const ok = await this.syncMicSink();
    if (!ok) return;
    if (seq !== undefined && seq !== this.loadSeq) return;
    if (!this.active || this.active !== active) return;

    const activeSrc = active.currentSrc || active.src;
    if (activeSrc && mic.src !== activeSrc) {
      mic.src = activeSrc;
      mic.load();
    }
    if (Number.isFinite(active.currentTime) && active.currentTime > 0) {
      try {
        mic.currentTime = active.currentTime;
      } catch {
        /* noop */
      }
    }
    this.applyVolume();
    try {
      await mic.play();
      if (this.active === active) {
        usePlayerStore.setState({ micActive: true, micError: null });
      }
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      if (name === "AbortError") return;
      usePlayerStore.setState({
        micActive: false,
        micError: `Ошибка трансляции в микрофон: ${errorMessage(error)}`,
      });
    }
  }

  async setMicEnabled(enabled: boolean): Promise<void> {
    const settings = useSettingsStore.getState();
    if (enabled && !settings.micDeviceId) {
      useUiStore
        .getState()
        .toast("Сначала выберите виртуальный микрофон в Настройках → «Микрофон».", "info");
      return;
    }
    settings.setMicEnabled(enabled);
    this.applyVolume();
    if (!enabled) {
      this.loadMicForActive();
      usePlayerStore.setState({ micActive: false, micError: null });
      useUiStore.getState().toast("Трансляция в микрофон выключена.", "info");
      return;
    }
    const ok = await this.syncMicSink();
    if (!ok) {
      const err = usePlayerStore.getState().micError;
      if (err) useUiStore.getState().toast(err, "error");
      return;
    }
    if (this.active && !this.active.paused) {
      await this.startMicPlayback();
    } else if (this.active) {
      this.loadMicForActive();
    }
    const label = useSettingsStore.getState().micDeviceLabel || "выбранное устройство";
    useUiStore.getState().toast(`Трансляция в микрофон включена: ${label}`, "success");
  }

  async toggleMicBroadcast(): Promise<void> {
    await this.setMicEnabled(!useSettingsStore.getState().micEnabled);
  }

  async setMicDevice(deviceId: string, label = ""): Promise<void> {
    useSettingsStore.getState().setMicDevice(deviceId, label);
    this.micBoundDeviceId = "";
    this.applyVolume();
    if (!deviceId) {
      this.loadMicForActive();
      usePlayerStore.setState({ micActive: false, micError: null });
      return;
    }
    if (useSettingsStore.getState().micEnabled) {
      const ok = await this.syncMicSink();
      if (ok && this.active && !this.active.paused) {
        await this.startMicPlayback();
      }
    }
  }

  setMicVolume(volume: number): void {
    useSettingsStore.getState().setMicVolume(volume);
    this.applyVolume();
  }

  setMicMuted(muted: boolean): void {
    useSettingsStore.getState().setMicMuted(muted);
    this.applyVolume();
  }

  setMicMonitor(monitor: boolean): void {
    useSettingsStore.getState().setMicMonitor(monitor);
    this.applyVolume();
  }

  // -------------------------------------------------------------------------
  // Анализатор для локальных файлов (создаётся только после жеста пользователя)
  // -------------------------------------------------------------------------

  private async enableAudioGraph(): Promise<void> {
    if (this.graphEnabled) {
      if (this.ctx && this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => undefined);
      }
      return;
    }
    if (this.graphAttempting || !this.localAudio) return;
    const Ctor = window.AudioContext ?? (window as AudioWithWebkit).webkitAudioContext;
    if (!Ctor) return;
    this.graphAttempting = true;
    let ctx: AudioContext | null = null;
    try {
      ctx = new Ctor();
      await ctx.resume();
      if (ctx.state !== "running") {
        await ctx.close().catch(() => undefined);
        return;
      }
      const source = ctx.createMediaElementSource(this.localAudio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      analyser.minDecibels = -85;
      analyser.maxDecibels = -20;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      this.ctx = ctx;
      this.analyser = analyser;
      this.freqData = new Uint8Array(analyser.frequencyBinCount);
      this.graphEnabled = true;
    } catch {
      if (ctx) {
        await ctx.close().catch(() => undefined);
      }
    } finally {
      this.graphAttempting = false;
    }
  }

  /** Возвращает уровни звука только для локального трека; для онлайн — null. */
  getAudioLevels(): AudioLevels | null {
    if (!this.graphEnabled || !this.analyser || !this.freqData) return null;
    const state = usePlayerStore.getState();
    if (!state.isPlaying || !state.current || state.current.provider !== "local") return null;
    this.analyser.getByteFrequencyData(this.freqData);
    const data = this.freqData;
    const band = (from: number, to: number): number => {
      let sum = 0;
      let count = 0;
      for (let i = from; i < to && i < data.length; i += 1) {
        sum += data[i] ?? 0;
        count += 1;
      }
      return count > 0 ? sum / count / 255 : 0;
    };
    const bass = band(1, 7);
    const mid = band(7, 28);
    const treble = band(28, 80);
    return { bass, mid, treble, level: bass * 0.5 + mid * 0.35 + treble * 0.15 };
  }

  // -------------------------------------------------------------------------
  // Загрузка и воспроизведение
  // -------------------------------------------------------------------------

  private updatePalette(track: Track, seq: number): void {
    const paletteSeq = ++this.paletteSeq;
    const apply = (palette: { a: string; b: string } | null) => {
      if (paletteSeq !== this.paletteSeq || seq !== this.loadSeq) return;
      if (usePlayerStore.getState().current?.id !== track.id) return;
      usePlayerStore.setState({ palette });
    };
    if (!track.coverUrl) {
      apply(null);
      return;
    }
    void extractPaletteFromUrl(track.coverUrl)
      .then(apply)
      .catch(() => apply(null));
  }

  /**
   * @param allowExternal разрешать ли открытие трека во внешнем приложении Spotify.
   * Для автоперехода очереди выключено, чтобы браузер не открывался сам по себе.
   */
  async loadTrack(track: Track, autoplay = true, allowExternal = true): Promise<void> {
    const seq = ++this.loadSeq;
    this.allowExternalForCurrent = allowExternal;
    const previous = usePlayerStore.getState();
    this.stopCurrent();
    this.historyAdded = false;
    usePlayerStore.setState({
      current: track,
      isLoading: true,
      isPlaying: false,
      positionMs: 0,
      durationMs: Math.max(0, track.durationMs),
      error: null,
      palette: previous.current?.id === track.id ? previous.palette : null,
    });
    this.updatePalette(track, seq);

    try {
      const info = await invokeCommand<StreamInfo>("resolve_stream", { track });
      if (seq !== this.loadSeq) return;
      if (info.kind === "external") {
        await this.handleExternal(info, track, allowExternal, autoplay, seq);
      } else {
        this.startDirect(info, track, autoplay, seq);
      }
    } catch (error) {
      if (seq !== this.loadSeq) return;
      this.failPlayback(errorMessage(error));
    }
  }

  /**
   * Ищет альтернативную публичную версию трека Spotify на YouTube (без обращения к DRM).
   * Сначала пробует точный запрос «основной исполнитель + очищенное название», затем
   * запасной вариант с полными именами — это надёжнее для треков с feat. и суффиксами.
   */
  private async findYouTubeFallback(track: Track, seq: number): Promise<Track | null> {
    for (const query of fallbackQueries(track)) {
      if (seq !== this.loadSeq) return null;
      try {
        const results = await invokeCommand<Track[]>("online_search", {
          query,
          source: "youtube",
          limit: 10,
        });
        if (seq !== this.loadSeq) return null;
        const match = pickYouTubeFallback(track, results);
        if (match) return match;
      } catch {
        // Сеть/yt-dlp не ответили — пробуем следующий вариант запроса, затем открываем Spotify.
      }
    }
    return null;
  }

  /**
   * Spotify не отдаёт полный аудиопоток сторонним приложениям. Если 30-секундного
   * превью нет, «Michael CLIENT» сначала ищет подходящую версию на YouTube (публичный поток
   * через yt-dlp) и только при неудаче открывает трек в Spotify — по явному нажатию.
   * DRM, платные ограничения и подписка Spotify при этом не обходятся.
   */
  private async handleExternal(
    info: StreamInfo,
    track: Track,
    allowExternal: boolean,
    autoplay: boolean,
    seq: number,
  ): Promise<void> {
    if (this.active) {
      try {
        this.active.pause();
      } catch {
        /* noop */
      }
    }
    this.active = null;

    if (track.provider === "spotify") {
      const fallback = await this.findYouTubeFallback(track, seq);
      if (seq !== this.loadSeq) return;
      if (fallback) {
        useUiStore
          .getState()
          .toast(`Spotify не отдаёт поток для «${track.title}» — включаем версию с YouTube.`, "info");
        await this.loadTrack(fallback, autoplay, false);
        return;
      }
    }

    if (track.provider === "spotify") {
      await this.openSpotifyFallback(track, allowExternal, seq);
      return;
    }
    if (!allowExternal) {
      usePlayerStore.setState({
        isLoading: false,
        isPlaying: false,
        error: "Полная версия доступна только в Spotify — нажмите на трек, чтобы открыть его.",
      });
      return;
    }
    usePlayerStore.setState({ isLoading: false, isPlaying: false, error: null });
    try {
      await invokeCommand("open_external", { url: info.url });
      useUiStore
        .getState()
        .toast(`Spotify не отдаёт полный поток для «${track.title}». Трек открыт в Spotify.`, "info");
    } catch (error) {
      this.failPlayback(errorMessage(error));
    }
  }

  private startDirect(info: StreamInfo, track: Track, autoplay: boolean, seq: number): void {
    const el = track.provider === "local" ? this.localAudio : this.remoteAudio;
    if (!el) {
      this.failPlayback("Аудиодвижок недоступен.");
      return;
    }
    this.active = el;
    el.src = info.url;
    el.load();
    this.loadMicForActive();
    if (autoplay) {
      usePlayerStore.setState({ isLoading: true });
      void this.playActive(seq);
    } else {
      usePlayerStore.setState({ isLoading: false });
    }
  }

  private async playActive(seq?: number): Promise<void> {
    const el = this.active;
    if (!el) return;
    if (seq !== undefined && seq !== this.loadSeq) return;
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    this.applyVolume();
    try {
      await el.play();
      void this.startMicPlayback(seq);
    } catch (error) {
      if (this.active !== el) return;
      if (seq !== undefined && seq !== this.loadSeq) return;
      const name = error instanceof DOMException ? error.name : "";
      if (name === "AbortError") return;
      if (name === "NotAllowedError") {
        this.failPlayback("Автозапуск заблокирован. Нажмите кнопку воспроизведения ещё раз.");
        return;
      }
      await this.handlePlaybackError(errorMessage(error));
    }
  }

  private loadByIndex(index: number, autoplay = true, allowExternal = true): void {
    const { queue } = usePlayerStore.getState();
    const track = queue[index];
    if (!track) return;
    this.shuffleBag = [];
    this.shuffleExhausted = false;
    usePlayerStore.setState({ index });
    void this.loadTrack(track, autoplay, allowExternal);
  }

  playTracks(tracks: Track[], startIndex = 0, contextLabel = ""): void {
    if (tracks.length === 0) return;
    const index = Math.min(Math.max(0, startIndex), tracks.length - 1);
    this.shuffleBag = [];
    this.shuffleExhausted = false;
    usePlayerStore.setState({ queue: [...tracks], index, contextLabel });
    const track = tracks[index];
    if (track) void this.loadTrack(track, true);
  }

  playShuffled(tracks: Track[], contextLabel = ""): void {
    if (tracks.length === 0) return;
    const shuffled = [...tracks];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const a = shuffled[i];
      const b = shuffled[j];
      if (a !== undefined && b !== undefined) {
        shuffled[i] = b;
        shuffled[j] = a;
      }
    }
    this.shuffleBag = [];
    this.shuffleExhausted = false;
    usePlayerStore.setState({ shuffle: true, queue: shuffled, index: 0, contextLabel });
    const first = shuffled[0];
    if (first) void this.loadTrack(first, true);
  }

  async togglePlay(): Promise<void> {
    const state = usePlayerStore.getState();
    if (!state.current) {
      if (state.queue.length > 0) {
        this.loadByIndex(Math.max(0, state.index), true);
      } else {
        useUiStore.getState().toast("Очередь пуста. Выберите трек в библиотеке или онлайн-поиске.", "info");
      }
      return;
    }
    if (state.error) {
      // Явное нажатие «Воспроизвести» может открыть трек Spotify во внешнем приложении.
      void this.loadTrack(state.current, true, true);
      return;
    }
    const el = this.active;
    if (!el) {
      if (!state.isLoading) void this.loadTrack(state.current, true);
      return;
    }
    if (el.paused) {
      if (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - 0.2) {
        el.currentTime = 0;
        usePlayerStore.setState({ positionMs: 0 });
      }
      await this.playActive();
    } else {
      el.pause();
    }
  }

  pause(): void {
    if (this.active && !this.active.paused) {
      this.active.pause();
    } else if (usePlayerStore.getState().isPlaying) {
      usePlayerStore.setState({ isPlaying: false });
    }
  }

  resume(): void {
    if (this.active && this.active.paused) {
      void this.playActive();
    }
  }

  stop(): void {
    this.loadSeq += 1;
    this.stopCurrent();
    usePlayerStore.setState({ isPlaying: false, isLoading: false, positionMs: 0 });
  }

  private refillShuffleBag(currentIndex: number): void {
    const length = usePlayerStore.getState().queue.length;
    const indices: number[] = [];
    for (let i = 0; i < length; i += 1) {
      if (i !== currentIndex) indices.push(i);
    }
    for (let i = indices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const a = indices[i];
      const b = indices[j];
      if (a !== undefined && b !== undefined) {
        indices[i] = b;
        indices[j] = a;
      }
    }
    this.shuffleBag = indices;
  }

  private stopAtQueueEnd(): void {
    usePlayerStore.setState({ isPlaying: false, isLoading: false, positionMs: usePlayerStore.getState().durationMs });
  }

  async next(auto = false): Promise<void> {
    const { queue, index, repeat, shuffle } = usePlayerStore.getState();
    if (queue.length === 0) return;

    if (shuffle) {
      if (this.shuffleBag.length === 0) {
        if (auto && repeat === "off" && this.shuffleExhausted) {
          this.stopAtQueueEnd();
          return;
        }
        this.refillShuffleBag(index);
        this.shuffleExhausted = false;
      }
      let nextIndex = this.shuffleBag.pop();
      if (nextIndex === undefined) {
        if (auto && repeat === "off") {
          this.stopAtQueueEnd();
          return;
        }
        nextIndex = index;
      }
      if (this.shuffleBag.length === 0) this.shuffleExhausted = true;
      this.loadByIndex(nextIndex, true, !auto);
      return;
    }

    let nextIndex: number;
    if (index + 1 < queue.length) {
      nextIndex = index + 1;
    } else if (repeat === "all" || !auto) {
      nextIndex = 0;
    } else {
      this.stopAtQueueEnd();
      return;
    }
    this.loadByIndex(nextIndex, true, !auto);
  }

  async previous(): Promise<void> {
    const { index, queue, repeat, positionMs, shuffle } = usePlayerStore.getState();
    if (queue.length === 0) return;
    if (positionMs > 3000) {
      this.seek(0);
      return;
    }
    let prevIndex: number;
    if (index > 0) {
      prevIndex = index - 1;
    } else if (repeat === "all") {
      prevIndex = queue.length - 1;
    } else {
      this.seek(0);
      return;
    }
    if (shuffle) {
      // В случайном порядке «назад» возвращает к началу текущего трека.
      this.seek(0);
      return;
    }
    this.loadByIndex(prevIndex, true);
  }

  private async handleEnded(): Promise<void> {
    const { repeat, current } = usePlayerStore.getState();
    if (!current) return;
    if (repeat === "one") {
      this.seek(0);
      await this.playActive();
      return;
    }
    await this.next(true);
  }

  seek(positionMs: number): void {
    const state = usePlayerStore.getState();
    const duration = state.durationMs > 0 ? state.durationMs : state.current?.durationMs ?? 0;
    const clamped = Math.max(0, Math.min(duration > 0 ? duration : Number.MAX_SAFE_INTEGER, positionMs));
    if (this.active && Number.isFinite(this.active.duration)) {
      try {
        this.active.currentTime = clamped / 1000;
        if (this.micAudio && useSettingsStore.getState().micEnabled && this.micAudio.src) {
          this.micAudio.currentTime = clamped / 1000;
        }
        usePlayerStore.setState({ positionMs: Math.round(clamped) });
      } catch {
        /* some streams are not seekable yet */
      }
    }
  }

  seekBy(deltaMs: number): void {
    const { positionMs, durationMs } = usePlayerStore.getState();
    const target = positionMs + deltaMs;
    this.seek(durationMs > 0 ? Math.min(durationMs, target) : Math.max(0, target));
  }

  setVolume(volume: number): void {
    const clamped = Math.min(1, Math.max(0, volume));
    useSettingsStore.getState().setVolume(clamped);
    for (const el of [this.localAudio, this.remoteAudio]) {
      if (el) el.volume = clamped;
    }
    usePlayerStore.setState({ volume: clamped });
  }

  setMuted(muted: boolean): void {
    useSettingsStore.getState().setMuted(muted);
    this.applyVolume();
  }

  toggleMute(): void {
    this.setMuted(!usePlayerStore.getState().muted);
  }

  toggleShuffle(): void {
    const shuffle = !usePlayerStore.getState().shuffle;
    this.shuffleBag = [];
    this.shuffleExhausted = false;
    usePlayerStore.setState({ shuffle });
  }

  cycleRepeat(): void {
    const current = usePlayerStore.getState().repeat;
    const next = current === "off" ? "all" : current === "all" ? "one" : "off";
    usePlayerStore.setState({ repeat: next });
  }

  addToQueue(track: Track): void {
    const state = usePlayerStore.getState();
    if (!state.current) {
      this.playTracks([track], 0, "Очередь");
    } else {
      this.shuffleBag = [];
      this.shuffleExhausted = false;
      usePlayerStore.setState({ queue: [...state.queue, track] });
    }
    useUiStore.getState().toast(`«${track.title}» добавлен в очередь`, "success");
  }

  playNext(track: Track): void {
    const state = usePlayerStore.getState();
    if (!state.current || state.queue.length === 0) {
      this.playTracks([track], 0, "Очередь");
    } else {
      const queue = [...state.queue];
      queue.splice(state.index + 1, 0, track);
      this.shuffleBag = [];
      this.shuffleExhausted = false;
      usePlayerStore.setState({ queue });
    }
    useUiStore.getState().toast(`«${track.title}» будет воспроизведён следующим`, "success");
  }

  removeFromQueue(index: number): void {
    const state = usePlayerStore.getState();
    if (index === state.index || index < 0 || index >= state.queue.length) return;
    const queue = state.queue.filter((_, i) => i !== index);
    const newIndex = index < state.index ? state.index - 1 : state.index;
    this.shuffleBag = [];
    this.shuffleExhausted = false;
    usePlayerStore.setState({ queue, index: newIndex });
  }

  clearQueue(): void {
    const { current } = usePlayerStore.getState();
    this.shuffleBag = [];
    this.shuffleExhausted = false;
    if (current) {
      usePlayerStore.setState({ queue: [current], index: 0 });
    } else {
      usePlayerStore.setState({ queue: [], index: -1 });
    }
  }

  jumpToQueueIndex(index: number): void {
    const { queue } = usePlayerStore.getState();
    if (index < 0 || index >= queue.length) return;
    this.loadByIndex(index, true);
  }

  /** Убирает удалённый из библиотеки трек из очереди; если он играл — останавливает воспроизведение. */
  removeTrackFromLibrary(trackId: string): void {
    const state = usePlayerStore.getState();
    const queue = state.queue.filter((track) => track.id !== trackId);
    this.shuffleBag = [];
    this.shuffleExhausted = false;
    if (state.current?.id === trackId) {
      this.loadSeq += 1;
      this.stopCurrent();
      usePlayerStore.setState({
        current: null,
        queue,
        index: -1,
        isPlaying: false,
        isLoading: false,
        positionMs: 0,
        durationMs: 0,
        palette: null,
        error: null,
      });
      return;
    }
    const index = state.current ? queue.findIndex((track) => track.id === state.current?.id) : -1;
    usePlayerStore.setState({ queue, index });
  }
}

export const player = new PlayerController();
