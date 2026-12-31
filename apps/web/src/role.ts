// O que a conta aberta pode fazer (GET /api/auth/session). A tela só esconde o que não vai funcionar: quem recusa a
// escrita de um leitor é o servidor, em todas as rotas.
import type { ReactNode } from "react";
import { browserLocale } from "./i18n/locale";

export type Role = "reader" | "writer" | "admin";
export interface Session {
  /** null: este servidor não usa contas */
  account: string | null;
  role: Role;
}

const KEY = "baak.role";
let session: Session = { account: null, role: "admin" };

export function setSession(account: string | null, role: unknown) {
  // um servidor anterior aos papéis não informa: a conta dele sempre pôde tudo
  session = { account, role: role === "reader" || role === "writer" ? role : "admin" };
  try {
    localStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

/** Sem conexão, vale o papel visto na última entrada. */
export function restoreSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (saved) setSession(saved.account ?? null, saved.role);
  } catch {
    /* nada guardado */
  }
}

export const currentSession = () => session;
export const canWrite = () => session.role !== "reader";
export const isAdmin = () => session.role === "admin";
export const readOnlyText = () =>
  browserLocale() === "en-US"
    ? "This account can only read. Ask whoever manages Baak for write access."
    : "Esta conta só pode ler. Peça acesso de escrita a quem administra o Baak.";

/** Ações que gravam: somem para quem só pode ler. */
export const WriteOnly = ({ children }: { children: ReactNode }) => (canWrite() ? children : null);
