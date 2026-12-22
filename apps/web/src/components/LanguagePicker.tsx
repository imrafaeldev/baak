// Language choice of the interface: saved in the browser and applied by reloading. The header shows it on wide
// screens; below 768 px the header has no room for it, so it moves into the theme dialog (see styles.css).
import { useState } from "react";
import { browserLocale, saveBrowserLocale, type Locale } from "../i18n/locale";

export function LanguagePicker({ className, heading = false }: { className: string; heading?: boolean }) {
  const [error, setError] = useState(false);
  const english = browserLocale() === "en-US";
  const label = english ? "Language" : "Idioma";
  return (
    <div className={className}>
      {heading && <h3 aria-hidden="true">{label}</h3>}
      <label>
        <span className="vh">{label}</span>
        <select aria-label={label} value={browserLocale()} onChange={(event) => {
          if (saveBrowserLocale(event.target.value as Locale)) window.location.reload();
          else setError(true);
        }}>
          <option value="pt-BR">Português</option>
          <option value="en-US">English</option>
        </select>
      </label>
      {error && <span role="alert">{english ? "Could not save language." : "Não foi possível salvar o idioma."}</span>}
    </div>
  );
}
