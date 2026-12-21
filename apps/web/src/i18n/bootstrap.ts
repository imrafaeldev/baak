import type { Locale } from "./locale";

/** Messages displayed before the main application has loaded. */
export const bootstrapMessages: Record<Locale, {
  checking: string;
  remote: string;
  databaseFailed: string;
  databaseStarting: string;
  continueFailed: string;
  setupTitle: string;
  checkingSession: string;
  retry: string;
}> = {
  "pt-BR": {
    checking: "Verificando configuração…",
    remote: "A configuração inicial deve ser feita localmente na máquina que executa o Baak, por segurança.",
    databaseFailed: "Não foi possível iniciar o banco configurado. Confira o terminal, reinicie o Baak e volte a esta página.",
    databaseStarting: "Configuração concluída. Iniciando o banco…",
    continueFailed: "Não foi possível continuar. Reabra a configuração para tentar novamente.",
    setupTitle: "Configuração inicial do Baak",
    checkingSession: "Verificando sessão…",
    retry: "Tentar de novo",
  },
  "en-US": {
    checking: "Checking setup…",
    remote: "Initial setup must be completed locally on the machine running Baak.",
    databaseFailed: "The configured database could not be started. Check the terminal, restart Baak, and return to this page.",
    databaseStarting: "Setup complete. Starting the database…",
    continueFailed: "Could not continue. Reopen setup and try again.",
    setupTitle: "Baak initial setup",
    checkingSession: "Checking session…",
    retry: "Try again",
  },
};
