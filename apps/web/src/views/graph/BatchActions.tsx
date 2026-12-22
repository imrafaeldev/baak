// Ações sobre o recorte inteiro: revisar, relacionar e pedir uma Change. A web não grava nenhuma delas (GOV-01): cada uma
// vira comandos ou um pedido para a pessoa conferir e rodar. Antes de copiar a revisão, cada item é relido no servidor; o
// que mudou desde que a tela abriu fica de fora e é avisado.
import { useState } from "react";
import { api, type Node } from "../../api";
import { linkCommand } from "../../components/AgentHandoff";
import { type ReviewResult, revalidateCommand } from "../../components/ReviewHandoff";
import { announce, writeClipboard } from "../../components/ui";
import { fmt, relationLabel, statusLabel, T } from "../../i18n";
import { browserLocale } from "../../i18n/locale";
import { useGraph } from "./context";

const t = (pt: string, en: string) => (browserLocale() === "en-US" ? en : pt);
const RESULT: Record<ReviewResult, string> = {
  unchanged: t("continua certo", "still right"),
  changed: t("mudou e foi atualizado", "changed and was updated"),
  invalid: t("não vale mais", "no longer holds"),
};
/** o que muda quando alguém revisa ou edita o item */
const version = (n: Node) => JSON.stringify([n.provenance.updatedAt ?? null, n.cycle.validatedAt, n.cycle.status, n.cycle.reviews]);

async function copy(text: string, done: string) {
  try {
    await writeClipboard(text);
    announce(done);
  } catch {
    announce(T.ui.copyFailed);
  }
}

export function BatchActions({ ids }: { ids: string[] }) {
  return (
    <>
      <details>
        <summary>{t("Revisar todos", "Review all")}</summary>
        <Review key={ids.join()} ids={ids} />
      </details>
      {ids.length > 1 && (
        <details>
          <summary>{t("Relacionar todos", "Link all")}</summary>
          <Link key={ids.join()} ids={ids} />
        </details>
      )}
      <details>
        <summary>{t("Pedir uma Change", "Request a Change")}</summary>
        <Change ids={ids} />
      </details>
    </>
  );
}

function Review({ ids }: { ids: string[] }) {
  const { project, idx } = useGraph();
  const items = ids.flatMap((id) => idx.nodes.get(id) ?? []);
  // só entra o que a pessoa conferiu: nada vem marcado
  const [checked, check] = useState<Record<string, ReviewResult | "">>({});
  const [note, write] = useState("");
  const [state, set] = useState<{ busy?: boolean; text?: string; stale?: string[] }>({});
  const chosen = items.filter((n) => checked[n.id]);
  const command = (list: Node[]) => list.map((n) => revalidateCommand(project, n.id, checked[n.id] as ReviewResult, note)).join("\n");
  const run = async () => {
    set({ busy: true });
    try {
      const fresh = new Map((await api.graph(project)).nodes.map((n) => [n.id, version(n)]));
      const ok = chosen.filter((n) => fresh.get(n.id) === version(n));
      const stale = chosen.filter((n) => !ok.includes(n)).map((n) => n.title);
      if (ok.length) await copy(command(ok), t("Comandos copiados.", "Commands copied."));
      set({ stale, text: ok.length ? t(`${fmt(ok.length)} ${ok.length === 1 ? "comando copiado" : "comandos copiados"}. Rode no terminal para gravar.`, `${fmt(ok.length)} ${ok.length === 1 ? "command" : "commands"} copied. Run in the terminal to record.`) : t("Nada foi copiado.", "Nothing was copied.") });
    } catch (e) {
      set({ text: t("Não foi possível conferir: ", "Could not check: ") + (e instanceof Error ? e.message : String(e)) });
    }
  };
  return (
    <>
      <p>{t("Confira cada um na fonte e diga o que encontrou.", "Check each one at its source and say what you found.")}</p>
      <ul className="lote">
        {items.map((n) => (
          <li key={n.id}>
            <span>
              {n.title} <small>{statusLabel(idx.status.get(n.id) ?? "active")}</small>
            </span>
            <select
              value={checked[n.id] ?? ""}
              aria-label={t("Resultado de ", "Result for ") + n.title}
              onChange={(e) => {
                check({ ...checked, [n.id]: e.target.value as ReviewResult | "" });
                set({});
              }}
            >
              <option value="">{t("não conferi", "not checked")}</option>
              {(Object.keys(RESULT) as ReviewResult[]).map((r) => (
                <option key={r} value={r}>
                  {RESULT[r]}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      <label className="lote-campo">
        {t("Como você conferiu", "How you checked")}
        <input type="text" value={note} maxLength={280} onChange={(e) => write(e.target.value)} />
      </label>
      {chosen.length > 0 && (
        <pre className="comando">
          <code>{command(chosen)}</code>
        </pre>
      )}
      <button type="button" disabled={!chosen.length || state.busy} onClick={() => void run()}>
        {state.busy ? t("Conferindo…", "Checking…") : t(`Copiar comandos (${fmt(chosen.length)})`, `Copy commands (${fmt(chosen.length)})`)}
      </button>
      <div role="status">
        {state.text && <p>{state.text}</p>}
        {!!state.stale?.length && (
          <p className="erro">
            {t("Mudaram desde que você abriu o mapa e ficaram de fora: ", "Changed since you opened the map and were left out: ")}
            {state.stale.join(", ")}
          </p>
        )}
      </div>
    </>
  );
}

function Link({ ids }: { ids: string[] }) {
  const { project, idx } = useGraph();
  const items = ids.flatMap((id) => idx.nodes.get(id) ?? []);
  const [to, aim] = useState(() => [...items].sort((a, b) => (idx.degree.get(b.id) ?? 0) - (idx.degree.get(a.id) ?? 0))[0]?.id ?? "");
  const [type, choose] = useState("part-of");
  const [why, explain] = useState("");
  const target = idx.nodes.get(to);
  const spec = idx.schema.relations?.find((r) => r.id === type);
  const fits = (n: Node) => !spec || ((!spec.from.length || spec.from.includes(n.type)) && (!spec.to.length || spec.to.includes(target?.type ?? "")));
  const rest = items.filter((n) => n.id !== to);
  const known = rest.filter((n) => idx.edges.has(`${n.id}|${type}|${to}`));
  const odd = rest.filter((n) => !known.includes(n) && !fits(n));
  const list = rest.filter((n) => !known.includes(n) && !odd.includes(n));
  const command = list.map((n) => linkCommand(project, n.id, type, to, why)).join("\n");
  return (
    <>
      <label className="lote-campo">
        {t("Cada um dos outros", "Each of the others")}
        <select value={type} onChange={(e) => choose(e.target.value)}>
          {idx.schema.relationTypes.map((r) => (
            <option key={r} value={r}>
              {relationLabel(r)}
            </option>
          ))}
        </select>
      </label>
      <label className="lote-campo">
        {t("Destino", "Target")}
        <select value={to} onChange={(e) => aim(e.target.value)}>
          {items.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
      </label>
      <label className="lote-campo">
        {t("Por que se relacionam", "Why they relate")}
        <input type="text" value={why} maxLength={280} onChange={(e) => explain(e.target.value)} />
      </label>
      {known.length > 0 && <p>{t(`${fmt(known.length)} já ${known.length === 1 ? "tem" : "têm"} essa relação.`, `${fmt(known.length)} already ${known.length === 1 ? "has" : "have"} this relation.`)}</p>}
      {odd.length > 0 && (
        <p className="erro">
          {t("O catálogo não aceita essa relação para: ", "The catalog does not accept this relation for: ")}
          {odd.map((n) => n.title).join(", ")}
        </p>
      )}
      {why.trim() && list.length > 0 && (
        <pre className="comando">
          <code>{command}</code>
        </pre>
      )}
      <button type="button" disabled={!why.trim() || !list.length} onClick={() => void copy(command, t("Comandos copiados.", "Commands copied."))}>
        {t(`Copiar comandos (${fmt(list.length)})`, `Copy commands (${fmt(list.length)})`)}
      </button>
    </>
  );
}

function Change({ ids }: { ids: string[] }) {
  const { project, idx } = useGraph();
  const [goal, aim] = useState("");
  const items = ids.flatMap((id) => idx.nodes.get(id) ?? []);
  const request = [
    t(`Proponha uma Change no projeto ${project} do baak.`, `Propose a Change in the baak project ${project}.`),
    `${t("Objetivo", "Goal")}: ${goal.trim()}`,
    t("Objetos envolvidos (leia cada um e as fontes antes de propor):", "Objects involved (read each one and its sources before proposing):"),
    ...items.map((n) => `- ${n.id} — ${n.title}`),
    t("Simule antes de criar e mostre os requisitos afetados.", "Simulate before creating and show the affected requirements."),
  ].join("\n");
  return (
    <>
      <label className="lote-campo">
        {t("O que deve mudar", "What should change")}
        <textarea rows={2} value={goal} maxLength={500} onChange={(e) => aim(e.target.value)} />
      </label>
      <button type="button" disabled={!goal.trim()} onClick={() => void copy(request, t("Pedido copiado. Cole no seu agente.", "Request copied. Paste it into your agent."))}>
        {t("Copiar pedido para o agente", "Copy request for the agent")}
      </button>
    </>
  );
}
