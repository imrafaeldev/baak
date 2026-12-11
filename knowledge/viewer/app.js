/* Visualizador do grafo de conhecimento — somente leitura. Orquestra os módulos (design.md D1). */
(function () {
  "use strict";
  const Baak = window.Baak;
  const { $, estado, B, lerFiltros, escreverFiltros } = Baak;

  function hashGrafo() {
    const s = JSON.stringify(estado.grafo);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16) + ":" + s.length;
  }

  /** Descarta valores inválidos da URL (ids inexistentes, tipos desconhecidos) sem erro. */
  function sanearUrl() {
    const f = lerFiltros();
    const antes = JSON.stringify(f);
    const existe = (id) => estado.nosPorId.has(id);
    const aresta = new Set(estado.grafo.arestas.map((a) => a.id));
    f.recolhidos = f.recolhidos.filter(existe);
    f.expandidos = f.expandidos.filter(existe);
    if (f.sel && !existe(f.sel) && !aresta.has(f.sel) && !f.sel.startsWith("__")) f.sel = "";
    if (f.relImpacto) f.relImpacto = f.relImpacto.filter((t) => t in Baak.PROPAGACAO);
    const doms = new Set(estado.dominios.map((d) => d.id).concat(["sem-dominio", "-"]));
    f.dominios = f.dominios.filter((d) => doms.has(d));
    // faixa de lente que não existe na lente ativa (URL antiga ou editada à mão)
    if (f.faixa && !Baak.faixasDaLente(f.lente).some((x) => x.id === f.faixa)) f.faixa = "";
    if (f.c && !(estado.canvases || []).some((x) => x.id === f.c)) { f.c = ""; f.foco = false; f.secao = ""; }
    if (f.modo === "impacto" && !existe(f.sel)) f.modo = "foco";
    if (f.modo === "caminho") {
      if (!existe(f.de)) { f.modo = "foco"; f.de = ""; f.para = ""; }
      else if (f.para && !existe(f.para)) f.para = "";
    }
    // links antigos com perfil=… são reescritos na forma nova (foco=1)
    if (JSON.stringify(f) !== antes || f.perfilLegado) escreverFiltros(f);
    return f;
  }

  /** Troca o tema do visualizador sem recarregar nem mover nós: relê os tokens e repinta grafo, fundo, minimapa e painéis. */
  function trocarTema(id) {
    const t = window.BaakTemas.conhecido(id) || window.BaakTemas.PADRAO;
    document.documentElement.dataset.tema = t;
    Baak.prefEscrever("tema", t);
    Baak.relerTema();
    Baak.colorir();
    Baak.recolorirFiltros();
    Baak.retematizar();
    Baak.fundo.invalidar();
    Baak.renderizar(false);
    if (Baak.minimapa) Baak.minimapa.redesenhar();
    // o canvas encaixado segue o tema do grafo
    const q = $("#leitor-quadro");
    try { if (q && q.contentDocument && q.contentDocument.documentElement) q.contentDocument.documentElement.dataset.tema = t; } catch (e) { /* quadro sem documento */ }
    const b = $("#btn-tema");
    b.title = "Tema: " + window.BaakTemas.nome(t);
    b.setAttribute("aria-label", "Escolher tema (atual: " + window.BaakTemas.nome(t) + ")");
    return t;
  }

  function montarTema() {
    const b = $("#btn-tema");
    const atual = document.documentElement.dataset.tema;
    b.title = "Tema: " + window.BaakTemas.nome(atual);
    b.setAttribute("aria-label", "Escolher tema (atual: " + window.BaakTemas.nome(atual) + ")");
    const seletor = window.BaakTemas.seletor((id) => { trocarTema(id); Baak.anunciar("Tema " + window.BaakTemas.nome(id)); });
    b.addEventListener("click", () => seletor.abrir());
    Baak.trocarTema = trocarTema;
  }

  async function iniciar() {
    const [grafo, schema] = await Promise.all([
      fetch("graph.json", { cache: "no-store" }).then((r) => r.json()),
      fetch("schema.json", { cache: "no-store" }).then((r) => r.json()),
    ]);
    estado.grafo = grafo;
    estado.schema = schema;
    // canvases que citam cada nó (seção do inspector); sem rota ou sem canvases, nada muda
    estado.canvases = await fetch("canvas/indice.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    estado.canvasesPorNo = new Map();
    for (const c of estado.canvases) for (const id of c.citados || c.nos || []) {
      if (!estado.canvasesPorNo.has(id)) estado.canvasesPorNo.set(id, []);
      estado.canvasesPorNo.get(id).push(c);
    }
    // texto pesquisável dos canvases: a busca usa o mesmo corpus da CLI (spec grafo-conhecimento/busca)
    estado.textosCanvas = await fetch("canvas/textos.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    Baak.opcoesBusca = (extra) => ({ canvases: estado.textosCanvas, sinonimos: estado.schema.sinonimos || null, agora: estado.agora, ...extra });
    Baak.trechoHtml = (segs) => (segs || []).map((s) => (s.m ? `<mark>${Baak.esc(s.t)}</mark>` : Baak.esc(s.t))).join("");
    Baak.urlBusca = (q) => {
      const p = new URLSearchParams({ q });
      const ag = new URLSearchParams(location.hash.slice(1)).get("agora");
      if (ag) p.set("agora", ag);
      return "busca.html?" + p.toString();
    };
    if (estado.teste) document.body.classList.add("teste");
    const f0 = lerFiltros();
    estado.agora = f0.agora ? new Date(f0.agora) : new Date();
    Baak.indexar();
    estado.corpus = B.corpusDe(estado.grafo, estado.textosCanvas, estado.schema.sinonimos || null, false);
    const f = sanearUrl();
    Baak.movimento.aplicar();
    Baak.montarUI();
    Baak.telaDosFiltros(f);
    // aberto por uma URL com lente: a legenda da lente já vem visível
    if (Baak.lenteAtiva(f)) { const d = document.querySelector('[data-sec="legenda"]'); if (d) d.open = true; }
    Baak.criarCy();
    Baak.fundo.montar();
    Baak.comandos.montar();
    Baak.palette.montar();
    Baak.minimapa.montar();
    Baak.toolbar.montar();
    montarTema();
    if (Baak.movel) Baak.movel.montar();
    if (Baak.espaco) Baak.espaco.montar(f);
    if (Baak.trilhas) Baak.trilhas.montar(f);
    window.BaakMudancas.integrar(Baak);
    if (f.sel && estado.nosPorId.has(f.sel)) { estado.forcados.add(f.sel); estado.centralizarProx = true; }
    // celular com canvas na URL: a folha do canvas cobre o grafo; o leitor pinta antes do primeiro layout do grafo
    if (estado.canvasAberto && Baak.movel && Baak.movel.ativo() && Baak.espaco) await Baak.espaco.leitorPronto(1500);
    Baak.renderizar(true);
    Baak.mudancas.montar();
    window.BaakViewer = {
      estado, buscar: B.buscar, pronto: true, exploracao: Baak,
      rotulosVisiveis: () => Baak.rotulosVisiveis(),
      posicoes: () => Object.fromEntries(estado.cy.nodes(":childless").map((n) => [n.id(), n.position()])),
      get contagemRecriacoes() { return estado.contagemRecriacoes; },
      marcarElementos: () => { estado.cy.elements().forEach((e) => { e.scratch("_marca", 1); }); },
      elementosMarcados: () => ({ marcados: estado.cy.elements().filter((e) => e.scratch("_marca")).length, total: estado.cy.elements().length }),
      hashGrafo,
      tema: () => Baak.TEMA,
      animacoesAtivas: () => Baak.movimento.ativas(),
      quadrosPendentes: () => Baak.movimento.pendentes(),
      metricas: () => Baak.movimento.metricas(),
      fundo: () => ({ grade: (estado.fundoInfo || {}).grade, desenhadas: (estado.fundoInfo || {}).regioes || 0, regioes: Baak.fundo.regioes() }),
    };
    document.body.dataset.pronto = "1";
  }

  iniciar().catch((e) => {
    $("#aviso").hidden = false;
    $("#aviso").textContent = "Falha ao carregar o grafo: " + e.message;
    console.error(e);
  });
})();
