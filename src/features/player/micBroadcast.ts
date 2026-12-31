/**
 * Вспомогательные функции для трансляции музыки в виртуальный микрофон.
 * На Windows отправка аудио в Discord / Steam / Zoom / игры выполняется через
 * виртуальный аудиокабель (например, VB-Cable или VoiceMeeter) и метод setSinkId.
 */

export interface AudioOutputDevice {
  deviceId: string;
  label: string;
  isVirtual: boolean;
  isDefault: boolean;
}

export type HTMLAudioWithSinkId = HTMLAudioElement & {
  sinkId?: string;
  setSinkId?: (deviceId: string) => Promise<void>;
};

const VIRTUAL_DEVICE_PATTERNS = [
  /vb-audio/i,
  /\bcable\b/i,
  /voicemeeter/i,
  /virtual\s*audio/i,
  /virtual\s*cable/i,
  /virtual\s*mic/i,
  /steam\s*streaming/i,
  /steelseries\s*sonar/i,
  /sonar\s*(microphone|chat|aux)/i,
  /blackhole/i,
  /soundflower/i,
  /mixamp/i,
];

/** Определяет, похоже ли имя устройства вывода на виртуальный аудиокабель. */
export function isVirtualAudioDeviceLabel(label: string): boolean {
  const trimmed = label.trim();
  if (!trimmed) return false;
  return VIRTUAL_DEVICE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/** Detects the VB-CABLE playback endpoint specifically (not other virtual devices). */
export function isVbCableInputDevice(device: AudioOutputDevice): boolean {
  return /cable\s+input/i.test(device.label) && /vb[-\s]?audio/i.test(device.label);
}

/** Проверяет, поддерживает ли текущий движок переключение устройства вывода (setSinkId). */
export function supportsAudioOutputSelection(): boolean {
  if (typeof Audio === "undefined") return false;
  const proto = HTMLMediaElement.prototype as HTMLAudioWithSinkId;
  return typeof proto.setSinkId === "function";
}

/**
 * Возвращает список доступных устройств вывода звука.
 * При `requestLabels = true` запрашивает разовый доступ к аудиоустройствам,
 * чтобы браузерный движок раскрыл настоящие названия устройств (например, `CABLE Input`).
 */
export async function listAudioOutputDevices(requestLabels = false): Promise<{
  devices: AudioOutputDevice[];
  labelsHidden: boolean;
}> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return { devices: [], labelsHidden: false };
  }

  if (requestLabels && typeof navigator.mediaDevices.getUserMedia === "function") {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
    } catch {
      // Пользователь мог отклонить доступ — просто покажем список без раскрытия имён.
    }
  }

  const raw = await navigator.mediaDevices.enumerateDevices();
  const outputs = raw.filter((device) => device.kind === "audiooutput");
  const labelsHidden = outputs.length > 0 && outputs.every((device) => !device.label.trim());

  const devices: AudioOutputDevice[] = outputs.map((device, index) => {
    const rawLabel = device.label.trim();
    const isDefault = device.deviceId === "default";
    const label = rawLabel || (isDefault ? "Устройство по умолчанию" : `Устройство вывода ${index + 1}`);
    return {
      deviceId: device.deviceId,
      label,
      isVirtual: isVirtualAudioDeviceLabel(rawLabel),
      isDefault,
    };
  });

  // Виртуальные кабели поднимаем вверх списка для удобства выбора.
  devices.sort((a, b) => {
    if (a.isVirtual !== b.isVirtual) return a.isVirtual ? -1 : 1;
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.label.localeCompare(b.label, "ru");
  });

  return { devices, labelsHidden };
}
