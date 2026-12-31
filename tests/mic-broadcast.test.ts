import { beforeEach, describe, expect, it } from "vitest";
import { isVbCableInputDevice, isVirtualAudioDeviceLabel } from "../src/features/player/micBroadcast";
import {
  DEFAULT_HOTKEYS,
  normalizeHotkeys,
  useSettingsStore,
} from "../src/features/settings/settingsStore";

describe("mic broadcast helpers", () => {
  it("detects virtual audio cable device labels", () => {
    expect(isVirtualAudioDeviceLabel("CABLE Input (VB-Audio Virtual Cable)")).toBe(true);
    expect(isVirtualAudioDeviceLabel("VoiceMeeter Input (VB-Audio VoiceMeeter VAIO)")).toBe(true);
    expect(isVirtualAudioDeviceLabel("Virtual Audio Cable")).toBe(true);
    expect(isVirtualAudioDeviceLabel("Steam Streaming Microphone")).toBe(true);
    expect(isVirtualAudioDeviceLabel("SteelSeries Sonar - Microphone")).toBe(true);
  });

  it("does not misclassify regular speakers or headphones", () => {
    expect(isVirtualAudioDeviceLabel("Speakers (Realtek(R) Audio)")).toBe(false);
    expect(isVirtualAudioDeviceLabel("Наушники (AirPods)")).toBe(false);
    expect(isVirtualAudioDeviceLabel("")).toBe(false);
  });

  it("requires the VB-CABLE output endpoint specifically", () => {
    expect(
      isVbCableInputDevice({
        deviceId: "cable",
        label: "CABLE Input (VB-Audio Virtual Cable)",
        isVirtual: true,
        isDefault: false,
      }),
    ).toBe(true);
    expect(
      isVbCableInputDevice({
        deviceId: "voicemeeter",
        label: "VoiceMeeter Input (VB-Audio VoiceMeeter VAIO)",
        isVirtual: true,
        isDefault: false,
      }),
    ).toBe(false);
    expect(
      isVbCableInputDevice({
        deviceId: "speakers",
        label: "Speakers (Realtek Audio)",
        isVirtual: false,
        isDefault: true,
      }),
    ).toBe(false);
  });

  it("includes mic_toggle in default and normalized hotkeys", () => {
    expect(DEFAULT_HOTKEYS.some((h) => h.action === "mic_toggle")).toBe(true);
    const normalized = normalizeHotkeys([{ action: "play_pause", accelerator: "Alt+P" }]);
    const mic = normalized.find((h) => h.action === "mic_toggle");
    expect(mic).toBeDefined();
    expect(mic?.accelerator).toBe("CommandOrControl+Alt+V");
  });
});

describe("mic broadcast settings store", () => {
  beforeEach(() => {
    useSettingsStore.setState({
      micEnabled: false,
      micDeviceId: "",
      micDeviceLabel: "",
      micVolume: 0.9,
      micMuted: false,
      micMonitor: true,
    });
  });

  it("updates mic device, enabled, mute, monitor and clamps volume", () => {
    const store = useSettingsStore.getState();
    store.setMicDevice("cable-123", "CABLE Input (VB-Audio Virtual Cable)");
    store.setMicEnabled(true);
    store.setMicVolume(1.5);
    store.setMicMuted(true);
    store.setMicMonitor(false);

    const updated = useSettingsStore.getState();
    expect(updated.micDeviceId).toBe("cable-123");
    expect(updated.micDeviceLabel).toBe("CABLE Input (VB-Audio Virtual Cable)");
    expect(updated.micEnabled).toBe(true);
    expect(updated.micVolume).toBe(1);
    expect(updated.micMuted).toBe(true);
    expect(updated.micMonitor).toBe(false);

    updated.setMicVolume(-0.2);
    expect(useSettingsStore.getState().micVolume).toBe(0);
  });
});
