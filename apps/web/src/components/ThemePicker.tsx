// Seletor de tema (o mesmo de temas.js do viewer): um cartão por tema, pintado com os tokens do tema que representa
// (o cartão carrega [data-tema]), e um por fonte, escrito nela; fica aberto para comparar e fecha por botão, Escape, fundo ou Voltar do aparelho.
import { useEffect, useRef, useState } from "react";
import { FONTS, useFont } from "../fonts";
import { T } from "../i18n";
import { useLayer } from "../layers";
import { THEMES, themeHint, themeName, useTheme } from "../theme";
import { Icon } from "./Icon";
import { LanguagePicker } from "./LanguagePicker";
import { announce } from "./ui";

export function ThemeButton() {
  const [open, setOpen] = useState(false);
  const { theme, setTheme } = useTheme();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="icone fantasma"
        aria-haspopup="dialog"
        aria-label={T.app.themeLabel}
        title={T.app.theme}
        onClick={() => setOpen(true)}
      >
        <Icon name="paleta" />
      </button>
      {open && (
        <ThemeDialog
          language
          current={theme}
          onPick={(id) => {
            setTheme(id);
            announce(T.themes.applied(themeName(id)));
          }}
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** Fonte da interface: vale para o app inteiro, inclusive os canvases com tema próprio. */
function FontGroup() {
  const { font, setFont } = useFont();
  return (
    <div className="tema-grupo" role="group" aria-label={T.fonts.group}>
      <h3>{T.fonts.title}</h3>
      <div className="tema-grade fonte-grade">
        {FONTS.map((f) => {
          const name = f.name || T.fonts.system;
          return (
            <button
              key={f.id}
              type="button"
              className="tema-cartao fonte-cartao"
              data-opcao-fonte={f.id}
              aria-pressed={font === f.id}
              onClick={() => void setFont(f.id).then(() => announce(T.fonts.applied(name)))}
            >
              <span className="fonte-amostra" aria-hidden="true">
                <span style={{ fontFamily: f.ui ? `"${f.ui}"` : "system-ui" }}>{T.fonts.sample}</span>
                <span style={{ fontFamily: f.mono ? `"${f.mono}"` : "ui-monospace, monospace" }}>Il1 O0</span>
              </span>
              <span className="tema-meta">
                <strong>{name}</strong>
                <small>{T.fonts.hints[f.id]}</small>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Diálogo de temas, reaproveitado pelo leitor de canvas (tema próprio por canvas). `reset` acrescenta "usar o do app". */
export function ThemeDialog({
  current,
  onPick,
  onClose,
  title = T.themes.title,
  reset,
  language = false,
}: {
  current: string;
  onPick: (id: string) => void;
  onClose: () => void;
  title?: string;
  reset?: { label: string; onClick: () => void };
  /** also offers the interface language and font (their only place in the app shell) */
  language?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayer("tema", true, onClose);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (!d.open) d.showModal();
    d.querySelector<HTMLButtonElement>('[data-tema][aria-pressed="true"]')?.focus();
  }, []);
  const groups = [
    ["escuro", T.themes.dark],
    ["claro", T.themes.light],
  ] as const;
  return (
    <dialog
      ref={dialog}
      className="seletor-tema"
      aria-labelledby="seletor-tema-titulo"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
    >
      <div className="tema-topo">
        <h2 id="seletor-tema-titulo">{title}</h2>
        <button type="button" className="tema-fechar" aria-label={T.themes.closeLabel} onClick={onClose}>
          {T.themes.close}
        </button>
      </div>
      {language && <LanguagePicker className="idioma-tema tema-grupo" heading />}
      {groups.map(([scheme, label]) => (
        <div key={scheme} className="tema-grupo" role="group" aria-label={T.themes.group(label)}>
          <h3>{label}</h3>
          <div className="tema-grade">
            {THEMES.filter((t) => t.scheme === scheme).map((t) => (
              <button
                key={t.id}
                type="button"
                className="tema-cartao"
                data-tema={t.id}
                aria-pressed={current === t.id}
                onClick={() => onPick(t.id)}
              >
                <span className="tema-amostra" aria-hidden="true">
                  <span className="tema-linhas">
                    <i />
                    <i />
                  </span>
                  <span className="tema-pontos">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
                <span className="tema-meta">
                  <strong>{themeName(t.id)}</strong>
                  <small>{themeHint(t.id)}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {language && <FontGroup />}
      {reset && (
        <div className="tema-grupo">
          <button type="button" className="tema-padrao" onClick={reset.onClick}>
            {reset.label}
          </button>
        </div>
      )}
    </dialog>
  );
}
