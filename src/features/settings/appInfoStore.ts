import { create } from "zustand";
import { invokeCommand, isTauriRuntime } from "../../shared/ipc";
import type { AppInfo } from "../../shared/types";

interface AppInfoState {
  info: AppInfo | null;
  load: () => Promise<void>;
}

export const useAppInfoStore = create<AppInfoState>((set) => ({
  info: null,
  load: async () => {
    if (!isTauriRuntime()) return;
    try {
      const info = await invokeCommand<AppInfo>("app_info");
      set({ info });
    } catch {
      /* информация о приложении необязательна для работы */
    }
  },
}));
