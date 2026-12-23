// Aviso no topo de uma lista de cenários: os trechos iguais em muitos deles, ditos uma vez. Nos cenários eles viram "…"
// até a pessoa pedir o texto inteiro.
import { type ReactNode, useMemo, useState } from "react";
import { findRepeats, RepeatContext } from "../canvas/repeats";
import { T } from "../i18n";

const M = T.marks;

export function Repeats({ steps, children }: { steps: string[]; children: ReactNode }) {
  const repeats = useMemo(() => findRepeats(steps), [steps]);
  const texts = useMemo(() => repeats.map((r) => r.text), [repeats]);
  const [whole, setWhole] = useState(false);
  if (!repeats.length) return <>{children}</>;
  return (
    <RepeatContext.Provider value={texts}>
      <div className="com-repetidos" data-inteiro={whole ? "" : undefined}>
        <div className="repetidos" role="note">
          <p>{M.repeats}</p>
          <ul>
            {repeats.map((r) => (
              <li key={r.text}>
                “{r.text}” <span className="muted">{M.repeatCount(r.count)}</span>
              </li>
            ))}
          </ul>
          <button type="button" aria-pressed={whole} onClick={() => setWhole(!whole)}>
            {M.wholeText}
          </button>
        </div>
        {children}
      </div>
    </RepeatContext.Provider>
  );
}
