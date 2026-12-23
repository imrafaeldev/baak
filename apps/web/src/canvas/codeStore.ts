// Onde ficam, no código e no baak, os nomes e as referências citados na tela (rotas `/code` e `/refs`). Cada texto registra
// o que tem; o que é de um mesmo desenho vai junto num pedido só, porque o baak usa os arquivos citados para desempatar
// definições repetidas entre repositórios.
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { api, type CodeRef, type TextRef } from "../api";

/** Cabem na URL com folga e no limite das rotas. */
const BATCH = 80;

/** Uma fila de nomes a localizar e o que já se sabe deles. */
class Queue<R> {
  /** `null`: o baak procurou e não achou */
  readonly found = new Map<string, R | null>();
  private readonly waiting = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly load: (names: string[]) => Promise<[string, R][]>,
    private readonly changed: () => void,
    private readonly order?: (a: string, b: string) => number,
  ) {}

  add(names: string[]) {
    for (const name of names) if (!this.found.has(name)) this.waiting.add(name);
    if (this.waiting.size && !this.timer) this.timer = setTimeout(() => void this.flush(), 30);
  }

  private async flush() {
    this.timer = undefined;
    const names = this.order ? [...this.waiting].sort(this.order) : [...this.waiting];
    this.waiting.clear();
    for (let i = 0; i < names.length; i += BATCH) {
      const batch = names.slice(i, i + BATCH);
      for (const name of batch) this.found.set(name, null);
      try {
        for (const [name, ref] of await this.load(batch)) this.found.set(name, ref);
      } catch {
        // sem rede ou servidor antigo: fica só a grafia, e a próxima tela tenta de novo
        for (const name of batch) this.found.delete(name);
        return;
      }
      this.changed();
    }
  }
}

export class CodeStore {
  version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly code: Queue<CodeRef>;
  private readonly refs: Queue<TextRef>;

  constructor(readonly project: string) {
    const changed = () => {
      this.version++;
      this.listeners.forEach((l) => l());
    };
    // caminhos primeiro: são eles que dizem de que repositório o texto fala
    this.code = new Queue(async (names) => (await api.codeRefs(project, names)).map((r) => [r.name, r]), changed, (a, b) => Number(b.includes("/")) - Number(a.includes("/")));
    this.refs = new Queue(async (keys) => (await api.textRefs(project, keys)).map((r) => [r.key, r]), changed);
  }

  get = (name: string): CodeRef | undefined => this.code.found.get(name) ?? undefined;
  mark = (key: string): TextRef | undefined => this.refs.found.get(key) ?? undefined;
  /** a resposta desta referência já chegou, achada ou não */
  answered = (key: string) => this.refs.found.has(key);

  request(names: string[], keys: string[]) {
    this.code.add(names);
    this.refs.add(keys);
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
}

export const CodeContext = createContext<CodeStore | null>(null);

/** O que um texto precisa localizar: nomes de código e referências. */
export interface Wants {
  names: string[];
  keys: string[];
}

export interface Lookup {
  version: number;
  get: (name: string) => CodeRef | undefined;
  mark: (key: string) => TextRef | undefined;
  answered: (key: string) => boolean;
}

const NEVER = () => () => {};

/** Registra o que um texto precisa e devolve quem o localiza (muda quando chegam respostas). */
export function useLookup(wants: Wants): Lookup {
  const store = useContext(CodeContext);
  const key = JSON.stringify([wants.names, wants.keys]);
  const empty = !wants.names.length && !wants.keys.length;
  useEffect(() => {
    if (!store || empty) return;
    const [names, keys] = JSON.parse(key) as [string[], string[]];
    store.request(names, keys);
  }, [store, key, empty]);
  const version = useSyncExternalStore(store && !empty ? store.subscribe : NEVER, () => (store && !empty ? store.version : 0), () => 0);
  return useMemo(
    () => ({ version, get: (name: string) => store?.get(name), mark: (k: string) => store?.mark(k), answered: (k: string) => store?.answered(k) ?? true }),
    [store, version],
  );
}
