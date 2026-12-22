// Layout fora da tela: recebe os nós e devolve posições em quadros, para o mapa se acomodar à vista sem travar.
import { done, type ForceInput, settling } from "./forces";

export interface LayoutJob {
  job: number;
  input: ForceInput;
  /** sem quadros intermediários: só o resultado (movimento reduzido) */
  quiet: boolean;
}
export interface LayoutFrame {
  job: number;
  /** x e y intercalados, na ordem dos ids pedidos */
  at: Float32Array;
  last: boolean;
}

const FRAME_MS = 45;
const scope = self as unknown as { onmessage: (e: MessageEvent<LayoutJob>) => void; postMessage: (m: LayoutFrame, transfer: Transferable[]) => void };

scope.onmessage = ({ data: { job, input, quiet } }) => {
  const s = settling(input);
  const body = new Map(s.nodes().map((b) => [b.id, b]));
  const send = (last: boolean) => {
    const at = new Float32Array(input.nodes.length * 2);
    input.nodes.forEach((n, i) => {
      at[i * 2] = body.get(n.id)!.x!;
      at[i * 2 + 1] = body.get(n.id)!.y!;
    });
    scope.postMessage({ job, at, last }, [at.buffer]);
  };
  let shown = performance.now();
  while (!done(s)) {
    s.tick();
    if (quiet || performance.now() - shown < FRAME_MS) continue;
    shown = performance.now();
    send(false);
  }
  send(true);
};
