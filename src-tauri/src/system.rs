use crate::models::{GameModeEvent, HotkeyBinding, MiniModeState, MiniPlayerState, NowPlayingInfo};
use crate::AppState;
use std::sync::atomic::Ordering;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalSize, Size};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Размеры компактного мини-плеера (логические пиксели).
const MINI_WIDTH: f64 = 420.0;
const MINI_HEIGHT: f64 = 252.0;
const MINI_MIN_WIDTH: f64 = 400.0;
const MINI_MIN_HEIGHT: f64 = 232.0;

// ---------------------------------------------------------------------------
// Трей и главное окно
// ---------------------------------------------------------------------------

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = app.emit("window-shown", ());
    }
}

/// Открывает ссылку в системном браузере (или приложение Spotify для `spotify:`).
/// Разрешены только http(s) и spotify-адреса — без передачи управления оболочке.
pub fn open_url(url: &str) -> Result<(), String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("spotify:")) {
        return Err("Эту ссылку нельзя открыть: поддерживаются только http(s) и spotify.".to_string());
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) || url.len() > 2048 {
        return Err("Некорректная ссылка.".to_string());
    }
    #[cfg(windows)]
    let spawned = std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
    #[cfg(target_os = "macos")]
    let spawned = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open").arg(url).spawn();
    spawned.map(|_| ()).map_err(|e| format!("Не удалось открыть ссылку в системе: {e}"))
}

pub fn toggle_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if visible && !minimized {
        let _ = window.hide();
        let _ = app.emit("window-hidden", ());
    } else {
        show_main_window(app);
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Открыть «Michael CLIENT»", true, None::<&str>)?;
    let play = MenuItem::with_id(app, "play_pause", "Плей / Пауза", true, None::<&str>)?;
    let previous = MenuItem::with_id(app, "previous", "Предыдущий трек", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Следующий трек", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &sep1, &play, &previous, &next, &sep2, &quit])?;

    let mut builder = TrayIconBuilder::with_id("sphera-tray")
        .tooltip("Michael CLIENT — музыкальный плеер")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "quit" => {
                let state = app.state::<AppState>();
                state.quitting.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            "play_pause" => {
                let _ = app.emit("tray-action", "play_pause");
            }
            "previous" => {
                let _ = app.emit("tray-action", "previous");
            }
            "next" => {
                let _ = app.emit("tray-action", "next");
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Глобальные горячие клавиши
// ---------------------------------------------------------------------------

pub fn apply_hotkeys(app: &AppHandle, bindings: &[HotkeyBinding]) -> Vec<String> {
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();
    let mut warnings = Vec::new();
    for binding in bindings {
        let accelerator = binding.accelerator.trim();
        let action = binding.action.trim();
        if accelerator.is_empty() || action.is_empty() {
            continue;
        }
        let action_owned = action.to_string();
        let result = manager.on_shortcut(accelerator, move |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let _ = app.emit("global-action", action_owned.as_str());
            }
        });
        if let Err(error) = result {
            warnings.push(format!("{accelerator}: {error}"));
        }
    }
    warnings
}

// ---------------------------------------------------------------------------
// Мини-плеер: то же окно, меняем размер и закрепляем поверх остальных
// ---------------------------------------------------------------------------

pub fn set_mini_mode(app: &AppHandle, enabled: bool) -> Result<MiniModeState, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Главное окно не найдено.".to_string())?;

    if enabled {
        let state = app.state::<AppState>();
        let mut restore = state.mini_restore.lock().map_err(|_| "Ошибка состояния окна.".to_string())?;
        if restore.is_none() {
            // Сохраняем внутренний размер: set_size на Windows задаёт именно его,
            // а outer_size включал бы невидимые поля тени и окно «росло» бы после мини-режима.
            *restore = Some(window.inner_size().map_err(|e| e.to_string())?);
        }
        drop(restore);
        // Развёрнутое окно на Windows игнорирует set_size, пока не выйти из maximized.
        let _ = window.unmaximize();
        window
            .set_min_size(Some(Size::Logical(LogicalSize::new(MINI_MIN_WIDTH, MINI_MIN_HEIGHT))))
            .map_err(|e| e.to_string())?;
        window.set_resizable(false).map_err(|e| e.to_string())?;
        window
            .set_size(Size::Logical(LogicalSize::new(MINI_WIDTH, MINI_HEIGHT)))
            .map_err(|e| e.to_string())?;
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
        state.mini_mode.store(true, Ordering::SeqCst);
        let _ = window.show();
        let _ = window.unminimize();
    } else {
        let state = app.state::<AppState>();
        let saved = state
            .mini_restore
            .lock()
            .map_err(|_| "Ошибка состояния окна.".to_string())?
            .take();
        state.mini_mode.store(false, Ordering::SeqCst);
        window
            .set_min_size(Some(Size::Logical(LogicalSize::new(960.0, 620.0))))
            .map_err(|e| e.to_string())?;
        window.set_resizable(true).map_err(|e| e.to_string())?;
        if let Some(size) = saved {
            window
                .set_size(Size::Physical(PhysicalSize::new(size.width.max(960), size.height.max(620))))
                .map_err(|e| e.to_string())?;
        }
        window.set_always_on_top(false).map_err(|e| e.to_string())?;
        let _ = window.show();
        let _ = window.unminimize();
        let _ = app.emit("window-shown", ());
    }
    Ok(MiniModeState { enabled })
}

/// Горячая клавиша «Показать / скрыть мини-плеер»:
/// — в обычном режиме переключает окно в мини-плеер;
/// — в мини-режиме скрывает или снова показывает окно, сохраняя компактный вид.
pub fn toggle_mini_player(app: &AppHandle) -> Result<MiniPlayerState, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Главное окно не найдено.".to_string())?;
    let state = app.state::<AppState>();
    let in_mini = state.mini_mode.load(Ordering::SeqCst);
    let visible = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false);

    if !in_mini {
        set_mini_mode(app, true)?;
        let _ = window.set_focus();
        let _ = app.emit("window-shown", ());
        return Ok(MiniPlayerState { mini: true, visible: true });
    }
    if visible {
        window.hide().map_err(|e| e.to_string())?;
        let _ = app.emit("window-hidden", ());
        Ok(MiniPlayerState { mini: true, visible: false })
    } else {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = app.emit("window-shown", ());
        Ok(MiniPlayerState { mini: true, visible: true })
    }
}

// ---------------------------------------------------------------------------
// Режим «Игра»: опрос процессов без инъекций
// ---------------------------------------------------------------------------

fn normalize_process_name(name: &str) -> String {
    let lower = name.trim().to_ascii_lowercase();
    let trimmed = lower.strip_suffix(".exe").unwrap_or(&lower).to_string();
    format!("{trimmed}.exe")
}

#[cfg(windows)]
fn snapshot_process_names() -> Vec<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };

    let mut names = Vec::new();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() {
            return names;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                names.push(String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase());
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
    }
    names
}

#[cfg(not(windows))]
fn snapshot_process_names() -> Vec<String> {
    Vec::new()
}

fn find_running_process(watched: &[String]) -> Option<String> {
    if watched.is_empty() {
        return None;
    }
    let normalized: Vec<String> = watched.iter().map(|name| normalize_process_name(name)).collect();
    let running = snapshot_process_names();
    running
        .into_iter()
        .find(|name| normalized.iter().any(|wanted| wanted == name))
}

pub fn game_watcher_loop(app: AppHandle) {
    let mut last_active: Option<Option<String>> = None;
    loop {
        std::thread::sleep(std::time::Duration::from_secs(2));
        let some_app = app.clone();
        let watched = {
            let state = some_app.state::<AppState>();
            state.game_watch.lock().map(|list| list.clone()).unwrap_or_default()
        };
        let running = find_running_process(&watched);
        let changed = match &last_active {
            Some(previous) => previous != &running,
            None => running.is_some(),
        };
        if changed {
            last_active = Some(running.clone());
            let _ = app.emit(
                "game-mode",
                GameModeEvent {
                    active: running.is_some(),
                    process: running,
                },
            );
        }
    }
}

pub fn set_game_watch(app: &AppHandle, processes: Vec<String>) {
    let state = app.state::<AppState>();
    if let Ok(mut guard) = state.game_watch.lock() {
        *guard = processes
            .into_iter()
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect();
    };
}

// ---------------------------------------------------------------------------
// Windows SMTC (System Media Transport Controls)
// ---------------------------------------------------------------------------

#[cfg(windows)]
pub fn update_now_playing(app: &AppHandle, info: &NowPlayingInfo) -> Result<(), String> {
    use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig};
    use std::ffi::c_void;
    use std::time::Duration;

    let state = app.state::<AppState>();
    let mut guard = state.smtc.lock().map_err(|_| "Не удалось получить доступ к SMTC.".to_string())?;
    if guard.is_none() {
        let hwnd = app
            .get_webview_window("main")
            .and_then(|window| window.hwnd().ok())
            .map(|handle| handle.0 as *mut c_void);
        let config = PlatformConfig {
            display_name: "Michael CLIENT",
            dbus_name: "com.sphera.player",
            hwnd,
        };
        let mut controls = MediaControls::new(config).map_err(|e| format!("SMTC недоступен: {e}"))?;
        let app_handle = app.clone();
        controls
            .attach(move |event| {
                let payload = match event {
                    MediaControlEvent::Play => Some(serde_json::json!({ "action": "play" })),
                    MediaControlEvent::Pause => Some(serde_json::json!({ "action": "pause" })),
                    MediaControlEvent::Toggle => Some(serde_json::json!({ "action": "toggle" })),
                    MediaControlEvent::Next => Some(serde_json::json!({ "action": "next" })),
                    MediaControlEvent::Previous => Some(serde_json::json!({ "action": "previous" })),
                    MediaControlEvent::Stop => Some(serde_json::json!({ "action": "stop" })),
                    MediaControlEvent::SetPosition(MediaPosition(position)) => {
                        Some(serde_json::json!({ "action": "seek", "positionMs": position.as_millis() as i64 }))
                    }
                    MediaControlEvent::SeekBy(direction, amount) => {
                        let millis = amount.as_millis() as i64;
                        let signed = match direction {
                            souvlaki::SeekDirection::Forward => millis,
                            souvlaki::SeekDirection::Backward => -millis,
                        };
                        Some(serde_json::json!({ "action": "seek_by", "deltaMs": signed }))
                    }
                    MediaControlEvent::Seek(direction) => {
                        let signed = match direction {
                            souvlaki::SeekDirection::Forward => 10_000,
                            souvlaki::SeekDirection::Backward => -10_000,
                        };
                        Some(serde_json::json!({ "action": "seek_by", "deltaMs": signed }))
                    }
                    _ => None,
                };
                if let Some(payload) = payload {
                    let _ = app_handle.emit("media-control", payload);
                }
            })
            .map_err(|e| format!("SMTC недоступен: {e}"))?;
        *guard = Some(controls);
    }

    let controls = guard.as_mut().ok_or_else(|| "SMTC не инициализирован.".to_string())?;
    let title = info.title.trim();
    let artist = info.artist.trim();
    let album = info.album.trim();
    let cover = info
        .cover_url
        .as_deref()
        .filter(|url| url.starts_with("http://") || url.starts_with("https://"));
    controls
        .set_metadata(MediaMetadata {
            title: if title.is_empty() { None } else { Some(title) },
            artist: if artist.is_empty() { None } else { Some(artist) },
            album: if album.is_empty() { None } else { Some(album) },
            cover_url: cover,
            duration: Some(Duration::from_millis(info.duration_ms.max(0) as u64)),
        })
        .map_err(|e| format!("Не удалось обновить метаданные SMTC: {e}"))?;
    let playback = if info.playing {
        MediaPlayback::Playing { progress: None }
    } else {
        MediaPlayback::Paused { progress: None }
    };
    controls
        .set_playback(playback)
        .map_err(|e| format!("Не удалось обновить состояние SMTC: {e}"))?;
    Ok(())
}

#[cfg(not(windows))]
pub fn update_now_playing(_app: &AppHandle, _info: &NowPlayingInfo) -> Result<(), String> {
    Ok(())
}

