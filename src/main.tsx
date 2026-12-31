import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import "@fontsource-variable/unbounded";
import "./styles/index.css";
import App from "./app/App";
import { applyThemeToDocument } from "./features/themes/themes";
import { useThemeStore } from "./features/themes/themeStore";

// Применяем сохранённую тему до первого кадра, чтобы не было вспышки чужой палитры.
applyThemeToDocument(useThemeStore.getState().activeTheme());

const container = document.getElementById("root");
if (!container) {
  throw new Error("Не найден корневой элемент приложения.");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
