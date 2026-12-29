// Peças compartilhadas das telas de Changes e specs: selo de estado, progresso, indicadores e alertas.
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { ago, T, utc } from "../../i18n";
import { type Alert, percent, stateLabel, when } from "./model";

const K = T.changes;

/** Selo do estado: proposta, implementação, concluída ou cancelada. */
export function StateBadge({ state }: { state: string }) {
  return (
    <span className="selo ch-estado" data-estado={state}>
      <span className="ch-ponto" aria-hidden="true" />
      {stateLabel(state)}
    </span>
  );
}

export function Progress({ done, total }: { done: number; total: number }) {
  return (
    <span className="ch-progresso" data-completo={total && done === total ? "1" : undefined}>
      <progress max={total || 1} value={done} aria-label={K.tasksProgressLabel(done, total)} />
      <span>{K.tasksProgress(done, total)}</span>
      {total > 0 && <span className="ch-pct">{percent(done, total)}%</span>}
    </span>
  );
}

/** Anel de progresso (decorativo: o número vem escrito ao lado). */
export const Ring = ({ pct }: { pct: number }) => <span className="ch-anel" style={{ "--p": pct } as React.CSSProperties} aria-hidden="true" />;

export function Kpi({ label, value, detail, tone, onClick, pressed, title }: { label: string; value: ReactNode; detail?: ReactNode; tone?: string; onClick?: () => void; pressed?: boolean; title?: string }) {
  const body = (
    <>
      <span className="ch-kpi-valor">{value}</span>
      <span className="ch-kpi-rotulo">{label}</span>
      {detail && <span className="ch-kpi-detalhe">{detail}</span>}
    </>
  );
  // indicador que filtra a lista: botão alternável, com o mesmo desenho do indicador estático
  if (onClick)
    return (
      <button type="button" className="ch-kpi ch-kpi-botao" data-tom={tone} aria-pressed={Boolean(pressed)} title={title} onClick={onClick}>
        {body}
      </button>
    );
  return (
    <div className="ch-kpi" data-tom={tone}>
      {body}
    </div>
  );
}

export function AlertBadges({ alerts }: { alerts: Alert[] }) {
  return (
    <>
      {alerts.map((a) => (
        <span key={a.id} className={`selo ${a.id === "conflicts" ? "suspeito" : "desatualizado"}`}>
          {a.label}
        </span>
      ))}
    </>
  );
}

/** Instante relativo ("há 3 dias") com o horário exato na dica. */
export function Time({ iso }: { iso?: string | null }) {
  if (!iso) return <span>—</span>;
  return (
    <time dateTime={iso} title={`${when(iso)} · ${utc(iso)}`}>
      {ago(iso)}
    </time>
  );
}

export const Ico = ({ name }: { name: Parameters<typeof Icon>[0]["name"] }) => (
  <span className="ch-ico" aria-hidden="true">
    <Icon name={name} />
  </span>
);
