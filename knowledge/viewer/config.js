/* baak:config — cinco papéis por harness, com validação, preview com diff, aplicação e reversão.
 * O token da sessão chega no fragmento da URL (nunca vai ao servidor na linha da requisição) e vira cabeçalho. */
(function () {
  "use strict";
  let english = false;
  let explicitLocale = null;
  // the first language of the browser that Baak speaks; English when there is none (same rule as i18n/locale.ts)
  const asked = navigator.languages ?? [];
  const browserLocale = asked.length ? asked.find((l) => /^(?:pt|en)(?:[-_.]|$)/i.test(l)) ?? "en-US" : "pt-BR";
  english = /^en/i.test(browserLocale);
  try {
    explicitLocale = localStorage.getItem("baak.locale");
    const preferred = explicitLocale ?? sessionStorage.getItem("baak-config:installation-locale") ?? browserLocale;
    english = /^en(?:[-_.]|$)/i.test(preferred);
  }
  catch (e) { /* The default locale remains available without storage. */ }
  const staticTexts = [...document.querySelectorAll("[data-en]")].map((element) => [element, element.textContent]);
  const staticLabels = [...document.querySelectorAll("[data-en-aria-label]")].map((element) => [element, element.getAttribute("aria-label")]);
  function localizeStatic() {
    document.documentElement.lang = english ? "en-US" : "pt-BR";
    for (const [element, portuguese] of staticTexts) element.textContent = english ? element.dataset.en : portuguese;
    for (const [element, portuguese] of staticLabels) element.setAttribute("aria-label", english ? element.dataset.enAriaLabel : portuguese);
  }
  localizeStatic();
  const translate = (portuguese, translated) => english ? translated : portuguese;
  const NOMES = { codex: "Codex", claude: "Claude Code", opencode: "OpenCode" };
  let PAPEIS = english
    ? { simples: "local, reversible tasks", medio: "conventional implementation", alto: "integration and refactoring", complexo: "architecture and invariants", orquestrador: "coordinates and delegates" }
    : { simples: "tarefas locais e reversíveis", medio: "implementação convencional", alto: "integração e refatoração", complexo: "arquitetura e invariantes", orquestrador: "coordena e delega" };
  let ROLE_NAMES = english
    ? { simples: "Simple", medio: "Medium", alto: "High", complexo: "Complex", orquestrador: "Orchestrator" }
    : { simples: "simples", medio: "medio", alto: "alto", complexo: "complexo", orquestrador: "orquestrador" };
  const CAMPOS = ["provedor", "modelo", "esforco"];
  const painel = document.getElementById("cf-painel");
  const abas = document.getElementById("cf-abas");
  const status = document.getElementById("cf-status");
  const parametros = new URLSearchParams(location.hash.slice(1));
  const automatico = new URLSearchParams(location.search).get("auto") === "1";
  let wizard = automatico || parametros.get("wizard") === "1";
  let token = parametros.get("t") || "";
  try {
    if (token) sessionStorage.setItem("baak-config:t", token);
    else token = sessionStorage.getItem("baak-config:t") || "";
    if (wizard) sessionStorage.setItem("baak-config:wizard", "1");
    else wizard = sessionStorage.getItem("baak-config:wizard") === "1";
  } catch (e) { /* sem armazenamento: vale o token da URL */ }
  const setupGuiado = wizard;
  history.replaceState(null, "", location.pathname);

  const seletorIdioma = document.getElementById("cf-idioma");
  seletorIdioma.value = english ? "en-US" : "pt-BR";
  seletorIdioma.addEventListener("change", () => {
    try {
      localStorage.setItem("baak.locale", seletorIdioma.value);
      explicitLocale = seletorIdioma.value;
      english = explicitLocale === "en-US";
      PAPEIS = english
        ? { simples: "local, reversible tasks", medio: "conventional implementation", alto: "integration and refactoring", complexo: "architecture and invariants", orquestrador: "coordinates and delegates" }
        : { simples: "tarefas locais e reversíveis", medio: "implementação convencional", alto: "integração e refatoração", complexo: "arquitetura e invariantes", orquestrador: "coordena e delega" };
      ROLE_NAMES = english
        ? { simples: "Simple", medio: "Medium", alto: "High", complexo: "Complex", orquestrador: "Orchestrator" }
        : { simples: "simples", medio: "medio", alto: "alto", complexo: "complexo", orquestrador: "orquestrador" };
      localizeStatic();
      if (setupGuiado) {
        document.getElementById("cf-titulo").textContent = translate("Configuração inicial do Baak", "Baak initial setup");
        document.title = document.getElementById("cf-titulo").textContent;
        if (revisaoConfirmada) revisar.textContent = translate("Confirmar e salvar", "Confirm and save");
      }
      if (estado) desenhar();
    } catch (e) {
      seletorIdioma.value = english ? "en-US" : "pt-BR";
      dizer(translate("Não foi possível salvar o idioma neste navegador.", "The language could not be saved in this browser."), "erro");
    }
  });

  let estado = null;
  let estadoSetup = null;
  let revisaoConfirmada = null;
  let atual = "codex";
  const rascunhos = {};   // harness → {override, papeis, sujo}
  const planos = {};      // harness → preview carregado
  const escopos = {};     // harness → onde aplicar (sobrevive ao recarregar o estado)
  let ocupado = false;

  function el(tag, attrs, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : String(v));
    }
    for (const f of filhos.flat()) if (f != null && f !== false) e.append(f instanceof Node ? f : document.createTextNode(String(f)));
    return e;
  }

  function dizer(texto, tipo) {
    status.textContent = texto;
    status.dataset.tipo = tipo || "";
  }

  async function api(rota, corpo) {
    const r = await fetch("api/" + rota, { method: corpo ? "POST" : "GET", cache: "no-store",
      headers: Object.assign({ "X-Baak-Token": token }, corpo ? { "Content-Type": "application/json" } : {}),
      body: corpo ? JSON.stringify(corpo) : undefined });
    let dados = {};
    try { dados = await r.json(); } catch (e) { /* resposta sem JSON */ }
    if (!r.ok) {
      const messages = {
        URL_INVALIDA: "Enter a database URL compatible with the selected database type.",
        CONEXAO_FALHOU: "The connection test failed. Check the address, credentials, TLS settings, and network, then try again.",
      };
      const message = english && messages[dados.codigo] ? messages[dados.codigo] : dados.mensagem || "HTTP " + r.status;
      const e = new Error(message); e.dados = dados; e.status = r.status; throw e;
    }
    return dados;
  }

  const copia = (o) => JSON.parse(JSON.stringify(o || {}));
  const info = () => estado.harnesses[atual];

  function rascunho(h) {
    if (!rascunhos[h]) {
      const d = estado.harnesses[h];
      const override = !wizard && Object.keys(d.override).length > 0;
      const origem = override ? d.efetivo : d.global;
      const papeis = {};
      for (const p of estado.papeis) papeis[p] = Object.fromEntries(CAMPOS.map((c) => [c, (origem[p] || {})[c] || ""]));
      rascunhos[h] = { override, papeis, sujo: false, erros: {} };
    }
    return rascunhos[h];
  }

  /** Papéis preenchidos; papel em branco que existia é removido ao salvar. */
  function corpoPapeis() {
    const r = rascunho(atual);
    const base = r.override ? info().override : info().global;
    const saida = {};
    for (const p of estado.papeis) {
      const v = r.papeis[p];
      if (v.provedor || v.modelo || v.esforco) {
        // no override, só vai o que difere do perfil global
        const g = info().global[p] || {};
        if (r.override && !info().override[p] && CAMPOS.every((c) => (g[c] || "") === v[c])) continue;
        saida[p] = v;
      } else if (base[p]) saida[p] = null;
    }
    return saida;
  }

  function campo(papel, nome, rotulo, controle, erro) {
    const id = `cf-${papel}-${nome}`;
    controle.id = id;
    if (erro) { controle.setAttribute("aria-invalid", "true"); controle.setAttribute("aria-describedby", `cf-${papel}-erro`); }
    return el("div", { class: "cf-campo" }, el("label", { for: id }, rotulo), controle);
  }

  function opcoes(valores, atualValor, vazio) {
    const lista = valores.slice();
    if (atualValor && !lista.some(([v]) => v === atualValor)) lista.push([atualValor, atualValor + translate(" (não disponível)", " (unavailable)")]);
    return [el("option", { value: "" }, vazio), ...lista.map(([v, t]) => el("option", { value: v, selected: v === atualValor }, t))];
  }

  function linha(papel) {
    const r = rascunho(atual);
    const v = r.papeis[papel];
    const cap = info().capacidades;
    const prov = cap.provedores.find((p) => p.id === v.provedor);
    const modelo = prov && prov.modelos.find((m) => m.id === v.modelo);
    const esforcos = modelo ? modelo.esforcos : prov ? prov.esforcos : [];
    const erros = (r.erros[papel] || []);
    const mudar = (nome, valor) => {
      v[nome] = valor;
      if (nome === "provedor") { v.modelo = ""; v.esforco = ""; }
      if (nome === "modelo") {
        const p = cap.provedores.find((x) => x.id === v.provedor);
        const m = p && p.modelos.find((x) => x.id === valor);
        if (m && !m.esforcos.includes(v.esforco)) v.esforco = "";
      }
      r.sujo = true;
      delete r.erros[papel];
      delete planos[atual];
      const foco = document.activeElement && document.activeElement.id;
      desenhar();
      if (foco) { const x = document.getElementById(foco); if (x) x.focus(); }
    };
    const aoMudar = (nome) => (e) => mudar(nome, e.target.value.trim());
    const livreProvedor = !cap.provedores.length;
    const provedor = livreProvedor
      ? el("input", { type: "text", value: v.provedor, autocomplete: "off", onchange: aoMudar("provedor") })
      : el("select", { onchange: aoMudar("provedor") }, opcoes(cap.provedores.map((p) => [p.id, p.id]), v.provedor, translate("escolha", "choose")));
    let seletorModelo;
    if (livreProvedor || (prov && prov.entradaLivre)) {
      const lista = `cf-${papel}-lista`;
      seletorModelo = el("span", null,
        el("input", { type: "text", value: v.modelo, list: lista, autocomplete: "off", placeholder: translate("id ou apelido", "ID or alias"), onchange: aoMudar("modelo") }),
        el("datalist", { id: lista }, (prov ? prov.modelos : []).map((m) => el("option", { value: m.id }, m.nome))));
    } else {
      seletorModelo = el("select", { disabled: !prov, onchange: aoMudar("modelo") },
        opcoes((prov ? prov.modelos : []).map((m) => [m.id, m.nome]), v.modelo, translate("escolha", "choose")));
    }
    const campoModelo = seletorModelo.tagName === "SPAN" ? seletorModelo.firstChild : seletorModelo;
    campoModelo.id = `cf-${papel}-modelo`;
    const temErro = (c) => erros.some((e) => e.caminho.endsWith("." + c));
    if (temErro("modelo")) { campoModelo.setAttribute("aria-invalid", "true"); campoModelo.setAttribute("aria-describedby", `cf-${papel}-erro`); }
    const esforco = el("select", { disabled: !esforcos.length && !v.esforco, onchange: aoMudar("esforco") },
      opcoes(esforcos.map((x) => [x, x]), v.esforco, esforcos.length ? translate("escolha", "choose") : translate("não se aplica", "not applicable")));
    const origem = (info().efetivo[papel] || {}).origem;
    return el("fieldset", { class: "cf-papel", "data-papel": papel },
      el("legend", { class: "vh" }, translate("Papel ", "Role ") + (ROLE_NAMES[papel] || papel)),
      el("div", { class: "cf-nome" }, el("strong", null, ROLE_NAMES[papel] || papel), el("small", null, PAPEIS[papel]),
        r.override && origem ? el("small", null, " · vigente: " + (origem === "global" ? "global" : "deste projeto")) : null),
      campo(papel, "provedor", translate("Provedor", "Provider"), provedor, temErro("provedor")),
      el("div", { class: "cf-campo" }, el("label", { for: `cf-${papel}-modelo` }, translate("Modelo", "Model")), seletorModelo),
      campo(papel, "esforco", translate("Esforço / variante", "Effort / variant"), esforco, temErro("esforco")),
      erros.length ? el("p", { class: "cf-erro", id: `cf-${papel}-erro` }, erros.map((e) => e.mensagem + (e.dica ? " — " + e.dica : "")).join("; ")) : null);
  }

  function marcarErros(problemas) {
    const r = rascunho(atual);
    r.erros = {};
    for (const p of problemas || []) {
      const papel = (p.caminho || "").split(".").slice(-2)[0];
      if (estado.papeis.includes(papel)) (r.erros[papel] = r.erros[papel] || []).push(p);
    }
  }

  async function executar(rotulo, fn) {
    if (ocupado) return;
    ocupado = true;
    for (const b of painel.querySelectorAll("button")) b.disabled = true;
    dizer(rotulo + "…");
    try {
      await fn();
    } catch (e) {
      const d = e.dados || {};
      marcarErros(d.erros || (d.caminho ? [d] : []));
      if (e.status === 409) { await carregar(false); }
      if (d.codigo === "PLANO_DESATUALIZADO") delete planos[atual];
      dizer(translate(`Não foi possível ${rotulo.toLowerCase()}: ${e.message}`, `Could not ${rotulo.toLowerCase()}: ${e.message}`) + (d.dica ? ` — ${d.dica}` : ""), "erro");
    } finally {
      ocupado = false;
      desenhar();
    }
  }

  const validar = () => executar(translate("Validar", "Validate"), async () => {
    const preenchidos = Object.fromEntries(Object.entries(corpoPapeis()).filter(([, v]) => v));
    if (!Object.keys(preenchidos).length) { dizer(translate("Nada preenchido para validar.", "Nothing has been entered to validate."), "erro"); return; }
    const r = await api("validar", { harness: atual, papeis: preenchidos });
    marcarErros(r.problemas);
    if (r.valido) dizer(translate("Combinações suportadas.", "Combinations are supported.") + (r.avisos.length ? translate(" Avisos: ", " Warnings: ") + r.avisos.join("; ") : ""), "ok");
    else dizer(translate(`${r.problemas.length} combinação(ões) não suportada(s).`, `${r.problemas.length} unsupported combination(s).`), "erro");
  });

  const salvar = () => executar(translate("Salvar", "Save"), async () => {
    const r = rascunho(atual);
    const papeis = corpoPapeis();
    if (!Object.keys(papeis).length) { dizer(translate("Nada a salvar.", "Nothing to save."), "ok"); r.sujo = false; return; }
    await api("salvar", { harness: atual, revisao: estado.revisao, override: r.override, papeis });
    delete rascunhos[atual];
    delete planos[atual];
    await carregar(false);
    dizer(translate("Perfil salvo. Veja o preview e aplique para atualizar o harness.", "Profile saved. Preview and apply it to update the harness."), "ok");
  });

  const escopo = () => escopos[atual] || "usuario";

  const previa = () => executar(translate("Gerar o preview", "Generate preview"), async () => {
    const e = escopo();
    planos[atual] = await api("preview", { harness: atual, escopo: e });
    dizer(translate("Preview pronto: nada foi escrito ainda.", "Preview ready. Nothing has been written yet."), "ok");
  });

  const aplicar = () => executar(translate("Aplicar", "Apply"), async () => {
    const p = planos[atual];
    const forcar = !!(document.getElementById("cf-forcar") || {}).checked;
    const r = await api("aplicar", { harness: atual, escopo: p.escopo, plano: p.plano, forcar });
    delete planos[atual];
    await carregar(false);
    dizer((r.mudou ? translate(`Aplicado: ${r.alterados.length} arquivo(s). `, `Applied: ${r.alterados.length} file(s). `) : translate("Nada mudou: já estava aplicado. ", "No changes: already applied. ")) + r.avisos.join(" "), "ok");
  });

  const reverter = () => executar(translate("Reverter", "Revert"), async () => {
    const r = await api("reverter", { harness: atual, escopo: escopo() });
    delete planos[atual];
    await carregar(false);
    dizer(translate(`Revertido: ${r.revertidos.length} arquivo(s). `, `Reverted: ${r.revertidos.length} file(s). `) + r.avisos.join(" "), "ok");
  });

  function desenhar() {
    if (!estado) return;
    const d = info();
    const r = rascunho(atual);
    const cap = d.capacidades;
    for (const b of abas.children) {
      const sel = b.dataset.h === atual;
      b.setAttribute("aria-selected", String(sel));
      b.tabIndex = sel ? 0 : -1;
    }
    painel.setAttribute("aria-labelledby", "cf-aba-" + atual);
    const alternar = el("input", { type: "checkbox", id: "cf-override", checked: r.override, onchange: (e) => {
      const marcado = e.target.checked;
      delete rascunhos[atual];
      const novo = rascunho(atual);
      novo.override = marcado;
      const origem = marcado ? d.efetivo : d.global;
      for (const p of estado.papeis) novo.papeis[p] = Object.fromEntries(CAMPOS.map((c) => [c, (origem[p] || {})[c] || ""]));
      desenhar();
      document.getElementById("cf-override").focus();
    } });
    const seletorEscopo = el("select", { id: "cf-escopo", onchange: (e) => { escopos[atual] = e.target.value; delete planos[atual]; desenhar(); document.getElementById("cf-escopo").focus(); } },
      el("option", { value: "usuario", selected: escopo() === "usuario" }, translate("minha conta", "my account")),
      el("option", { value: "projeto", selected: escopo() === "projeto" }, translate("só a pasta deste projeto", "this project directory only")));
    const sit = d.situacao[escopo()] || {};
    const plano = planos[atual];
    const conflitos = plano ? plano.conflitos.length : 0;
    painel.replaceChildren(...[
      el("p", { class: "cf-meta" }, cap.instalado ? `${NOMES[atual]} ${cap.versao || translate("(versão desconhecida)", "(unknown version)")}` : translate(`${NOMES[atual]} não encontrado nesta máquina`, `${NOMES[atual]} was not found on this machine`),
        translate(` · delegação: ${cap.delegacao.mecanismo} · comandos: ${cap.comandos.formato}`, ` · delegation: ${cap.delegacao.mecanismo} · commands: ${cap.comandos.formato}`)),
      cap.avisos.length ? el("ul", { class: "cf-lista" }, cap.avisos.map((a) => el("li", null, a))) : null,
      el("details", null, el("summary", null, translate("Limitações deste harness", "Harness limitations")), el("ul", { class: "cf-lista" }, cap.limitacoes.map((a) => el("li", null, a)))),
      el("section", { class: "cf-cartao", "aria-labelledby": "cf-t-perfil" },
        el("h2", { id: "cf-t-perfil" }, translate("Perfil dos cinco agentes", "Five-agent profile")),
        !wizard ? el("label", { class: "cf-opcao" }, alternar, translate(`Usar um perfil próprio no projeto “${estado.projeto}”`, `Use a project-specific profile for “${estado.projeto}”`)) : null,
        estado.papeis.map(linha),
        el("div", { class: "cf-acoes" },
          el("button", { type: "button", id: "cf-validar", onclick: validar }, translate("Validar", "Validate")),
          !wizard ? el("button", { type: "button", id: "cf-salvar", class: "primario", onclick: salvar }, translate("Salvar perfil", "Save profile")) : null,
          r.sujo ? el("span", { class: "cf-meta" }, translate("alterações não salvas", "unsaved changes")) : null)),
      !wizard ? el("section", { class: "cf-cartao", "aria-labelledby": "cf-t-aplicar" },
        el("h2", { id: "cf-t-aplicar" }, translate("Aplicar no harness", "Apply to harness")),
        el("div", { class: "cf-acoes" }, el("label", { for: "cf-escopo" }, translate("Onde", "Where")), seletorEscopo,
          el("button", { type: "button", id: "cf-preview", onclick: previa, disabled: r.sujo }, translate("Ver preview", "Preview")),
          el("button", { type: "button", id: "cf-aplicar", class: "primario", onclick: aplicar, disabled: !plano || r.sujo }, translate("Aplicar", "Apply")),
          el("button", { type: "button", id: "cf-reverter", onclick: reverter, disabled: !sit.aplicado }, translate("Reverter última aplicação", "Revert last application"))),
        r.sujo ? el("p", { class: "cf-meta" }, translate("Salve o perfil antes do preview.", "Save the profile before previewing.")) : null,
        el("p", { class: "cf-meta" }, translate(`Situação: ${sit.estado || "desconhecida"} · ${sit.destino || ""}`, `Status: ${sit.estado || "unknown"} · ${sit.destino || ""}`)),
        (sit.problemas || []).length ? el("ul", { class: "cf-lista" }, sit.problemas.map((p) => el("li", null, p))) : null,
        plano ? el("div", { id: "cf-plano" },
          conflitos ? el("label", { class: "cf-opcao" }, el("input", { type: "checkbox", id: "cf-forcar" }), `Substituir ${conflitos} arquivo(s) que não são do baak (com backup)`) : null,
          plano.arquivos.map((a) => el("details", { class: "cf-arquivo" },
            el("summary", null, el("span", { class: "cf-acao " + a.acao }, a.acao), " ", a.arquivo),
            a.diff ? el("pre", { tabindex: "0", "aria-label": "Diferenças de " + a.relativo }, a.diff) : el("p", { class: "cf-meta" }, "sem mudanças"))),
          el("ul", { class: "cf-lista cf-avisos" }, plano.avisos.map((a) => el("li", null, a)))) : null) : null,
    ].filter(Boolean));
    painel.hidden = false;
  }

  async function carregar(atualizarCatalogo) {
    estado = await api("estado" + (atualizarCatalogo ? "?atualizar=1" : ""));
    document.getElementById("cf-projeto").textContent = translate(`projeto ${estado.projeto} · ${estado.diretorio} · ${estado.arquivo}`, `project ${estado.projeto} · ${estado.diretorio} · ${estado.arquivo}`);
    for (const h of Object.keys(rascunhos)) if (!rascunhos[h].sujo) delete rascunhos[h];
  }

  function montarAbas() {
    const ids = Object.keys(NOMES);
    abas.replaceChildren(...ids.map((h) => el("button", { type: "button", role: "tab", id: "cf-aba-" + h, "data-h": h, "aria-controls": "cf-painel",
      onclick: () => { atual = h; dizer(""); desenhar(); } }, NOMES[h])));
    abas.addEventListener("keydown", (e) => {
      const passo = { ArrowRight: 1, ArrowLeft: -1, Home: -ids.indexOf(atual), End: ids.length - 1 - ids.indexOf(atual) }[e.key];
      if (passo === undefined) return;
      e.preventDefault();
      atual = ids[(ids.indexOf(atual) + passo + ids.length) % ids.length];
      desenhar();
      document.getElementById("cf-aba-" + atual).focus();
    });
    abas.hidden = false;
  }

  document.getElementById("cf-atualizar").addEventListener("click", () => executar("Atualizar os catálogos", async () => {
    await carregar(true);
    dizer("Catálogos atualizados.", "ok");
  }));
  const tipoBanco = document.getElementById("setup-tipo");
  const urlBanco = document.getElementById("setup-url");
  const exemploBanco = document.querySelector("#setup-exemplo code");
  const ajudaBanco = document.getElementById("setup-ajuda");
  const etapas = document.getElementById("setup-etapas");
  const formBanco = document.getElementById("setup-teste");
  const revisar = document.getElementById("setup-confirmar");
  let versaoBanco = 0;
  let testeValido = false;

  function etapaAtual(indice) {
    if (!setupGuiado) return;
    document.body.dataset.setupEtapa = String(indice + 1);
    [...etapas.children].forEach((passo, i) => {
      if (i === indice) passo.setAttribute("aria-current", "step");
      else passo.removeAttribute("aria-current");
    });
    document.getElementById("setup-perfis").hidden = indice === 0;
  }

  if (setupGuiado) {
    etapas.hidden = false;
    document.getElementById("cf-titulo").textContent = translate("Configuração inicial do Baak", "Baak initial setup");
    document.title = translate("Configuração inicial do Baak", "Baak initial setup");
    etapaAtual(0);
    revisar.disabled = true;
    formBanco.addEventListener("input", () => {
      versaoBanco++;
      testeValido = false;
      revisaoConfirmada = null;
      revisar.disabled = true;
      revisar.textContent = translate("Revisar configuração", "Review configuration");
      document.getElementById("setup-resultado").textContent = translate("Teste a conexão com os dados atualizados.", "Test the connection with the updated settings.");
      document.getElementById("setup-salvar-status").textContent = "";
      etapaAtual(0);
    });
  }

  function atualizarExemploBanco() {
    const { exemplo, ajuda } = tipoBanco.selectedOptions[0].dataset;
    urlBanco.placeholder = exemplo;
    exemploBanco.textContent = exemplo;
    ajudaBanco.textContent = ajuda || "";
    ajudaBanco.hidden = !ajuda;
  }

  tipoBanco.addEventListener("change", atualizarExemploBanco);
  atualizarExemploBanco();

  formBanco.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const output = document.getElementById("setup-resultado");
    const button = form.querySelector("button");
    const versao = versaoBanco;
    button.disabled = true;
    if (setupGuiado) revisar.disabled = true;
    output.textContent = translate("Testando conexão…", "Testing connection…");
    try {
      const tipo = tipoBanco.value;
      const manter = document.getElementById("setup-manter").checked;
      await api("setup/testar", {
        url: urlBanco.value,
        token: document.getElementById("setup-token").value || null,
        manter, tipo,
      });
      if (versao !== versaoBanco) return;
      testeValido = true;
      if (setupGuiado) revisar.disabled = false;
      etapaAtual(1);
      output.textContent = tipo === "sqlite" && !manter
        ? translate("Teste concluído. Um arquivo SQLite novo será criado ao abrir o banco.", "Test complete. A new SQLite file will be created when the database opens.")
        : translate("Conexão verificada.", "Connection verified.");
    } catch (error) {
      if (versao !== versaoBanco) return;
      testeValido = false;
      etapaAtual(0);
      output.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  revisar.addEventListener("click", async (event) => {
    const output = document.getElementById("setup-salvar-status");
    const button = event.currentTarget;
    const url = urlBanco.value;
    const manter = document.getElementById("setup-manter").checked;
    if (setupGuiado && !testeValido) return;
    if (!url && !manter) { output.textContent = translate("Informe a URL do banco antes de confirmar.", "Enter the database URL before confirming."); return; }
    const anterior = atual;
    const perfis = {};
    for (const h of Object.keys(rascunhos)) {
      if (!rascunhos[h].sujo) continue;
      atual = h;
      const papeis = corpoPapeis();
      if (Object.keys(papeis).length) perfis[h] = papeis;
    }
    atual = anterior;
    const dados = {
      url, token: document.getElementById("setup-token").value || null, manter,
      tipo: tipoBanco.value,
      idioma: english ? "en-US" : "pt-BR",
      revisao: estadoSetup.revisao, revisaoPerfis: estado?.revisao ?? estadoSetup.revisaoPerfis, perfis,
    };
    const revisao = JSON.stringify(dados);
    if (revisao !== revisaoConfirmada) {
      etapaAtual(2);
      revisaoConfirmada = revisao;
      const resumo = Object.entries(perfis).flatMap(([h, papeis]) =>
        Object.entries(papeis).map(([p, v]) => `${h}/${p}: ${v ? v.provedor + "/" + v.modelo : "remover"}`));
      output.textContent = english
        ? `Database: ${manter ? "keep current" : dados.tipo}. Profiles: ${resumo.join(", ") || "no changes"}. The configuration will be used the next time the database opens. Data remains in the original database. Review before confirming.`
        : `Banco: ${manter ? "manter o atual" : dados.tipo}. Perfis: ${resumo.join(", ") || "nenhuma alteração"}. A configuração será usada na próxima abertura do banco. Os dados continuam no banco de origem. Confira antes de confirmar.`;
      button.textContent = translate("Confirmar e salvar", "Confirm and save");
      return;
    }
    button.disabled = true;
    output.textContent = translate("Validando e salvando…", "Validating and saving…");
    try {
      await api("setup/concluir", dados);
      versaoBanco = 0;
      urlBanco.value = "";
      document.getElementById("setup-token").value = "";
      try { sessionStorage.removeItem("baak-config:wizard"); } catch (e) { /* sessão sem armazenamento */ }
      revisaoConfirmada = null;
      for (const r of Object.values(rascunhos)) r.sujo = false;
      let pendentes;
      try {
        estadoSetup = await api("setup");
        pendentes = estadoSetup.pendentes || [];
      } catch (error) {
        output.textContent = translate("Configuração salva, mas não foi possível verificar o estado; reabra o painel.", "Configuration saved, but its state could not be checked. Reopen the panel.");
        return;
      }
      if (automatico && estadoSetup.concluido) {
        retomarAplicacao();
        return;
      }
      output.textContent = pendentes.length
        ? translate(`Banco salvo. Complete os cinco papéis e aplique os perfis: ${pendentes.join(", ")}; depois verifique e conclua.`, `Database saved. Complete all five roles and apply these profiles: ${pendentes.join(", ")}; then check and finish.`)
        : translate("Configuração concluída. Reinicie o Baak para usar o banco.", "Setup complete. Restart Baak to use the database.");
      document.getElementById("setup-finalizar").hidden = pendentes.length === 0;
      wizard = false;
      try {
        await carregar(false);
        desenhar();
      } catch (error) {
        output.textContent += translate(" Não foi possível atualizar os perfis; reabra o painel.", " Profiles could not be refreshed; reopen the panel.");
      }
    } catch (error) {
      const details = (error.dados?.erros || []).map((e) => e.mensagem).filter(Boolean);
      output.textContent = [error.message, ...details].join(" — ");
      button.disabled = false;
      revisaoConfirmada = null;
      button.textContent = translate("Revisar configuração", "Review configuration");
    }
  });
  document.getElementById("setup-finalizar").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const output = document.getElementById("setup-salvar-status");
    button.disabled = true;
    try {
      await api("setup/finalizar", {});
      if (automatico) retomarAplicacao();
      else output.textContent = translate("Configuração concluída. Reinicie o Baak para usar o banco.", "Setup complete. Restart Baak to use the database.");
      button.hidden = true;
    } catch (error) {
      output.textContent = `${error.message}${error.dados?.dica ? " — " + error.dados.dica : ""}`;
    } finally {
      button.disabled = false;
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if ((setupGuiado && versaoBanco > 0) || Object.values(rascunhos).some((r) => r.sujo)) e.preventDefault();
  });

  function retomarAplicacao() {
    document.getElementById("setup-salvar-status").textContent = translate("Configuração concluída. Iniciando o banco…", "Setup complete. Starting the database…");
    window.parent.postMessage({ type: "baak-setup-complete" }, location.origin);
  }

  (async () => {
    if (!token && !automatico) { dizer("Sessão sem token: abra o painel por “baak config abrir” (ou baak:config).", "erro"); return; }
    try {
      if (wizard) {
        estadoSetup = await api("setup");
        if (explicitLocale === null) {
          const installationLocale = estadoSetup.idioma || browserLocale;
          const installationEnglish = /^en(?:[-_.]|$)/i.test(installationLocale);
          if (installationEnglish !== english) {
            try {
              sessionStorage.setItem("baak-config:installation-locale", installationLocale);
              location.assign(location.pathname + (automatico ? "?auto=1" : ""));
              return;
            } catch (e) { /* Keep the current language if session storage is unavailable. */ }
          }
        }
        if (automatico && estadoSetup.concluido) {
          retomarAplicacao();
          return;
        }
        document.getElementById("setup-concluir").hidden = false;
        document.getElementById("setup-destino").textContent = translate(`Credenciais: ${estadoSetup.arquivo} (permissão 0600).`, `Credentials: ${estadoSetup.arquivo} (permissions 0600).`);
        document.getElementById("setup-manter-label").hidden = !estadoSetup.configurado;
        if (!estadoSetup.concluido && estadoSetup.pendentes?.length) {
          wizard = false;
          etapaAtual(2);
          document.getElementById("setup-banco").hidden = true;
          document.getElementById("setup-confirmar").hidden = true;
          document.getElementById("setup-finalizar").hidden = false;
          document.getElementById("setup-salvar-status").textContent = translate(`Aplique os perfis pendentes: ${estadoSetup.pendentes.join(", ")}.`, `Apply the pending profiles: ${estadoSetup.pendentes.join(", ")}.`);
        }
      }
    } catch (e) {
      dizer(translate("Não foi possível abrir o painel: ", "Could not open the panel: ") + e.message, "erro");
      return;
    }
    try {
      dizer(translate("Carregando os catálogos de modelos…", "Loading model catalogs…"));
      await carregar(false);
      montarAbas();
      desenhar();
      dizer(setupGuiado ? "" : translate("Escolha um harness. Cada um tem o próprio perfil.", "Choose a harness. Each has its own profile."));
    } catch (e) {
      dizer(translate("Não foi possível carregar os catálogos de modelos: ", "Could not load model catalogs: ") + e.message, "erro");
    }
    document.body.dataset.pronto = "1";
  })();
})();
