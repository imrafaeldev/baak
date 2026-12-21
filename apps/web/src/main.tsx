import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { redirectLegacyPage } from "./router";
import { browserLocale, setInstallationLocale } from "./i18n/locale";
import "./themes.css";
import "./styles.css";
import "./styles/canvas.css";

redirectLegacyPage();
async function start() {
  try {
    const response = await fetch("/api/locale", { cache: "no-store", signal: AbortSignal.timeout(1500) });
    if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
      const data = await response.json();
      if (typeof data.language === "string") setInstallationLocale(data.language);
    }
  } catch { /* The stored browser preference remains available offline. */ }
  document.documentElement.lang = browserLocale();
  const [{ App }, { applyTheme }] = await Promise.all([import("./App"), import("./theme")]);
  applyTheme();
  createRoot(document.getElementById("root")!).render(
    <StrictMode><App /></StrictMode>,
  );
}

void start();
