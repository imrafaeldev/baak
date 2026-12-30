import { browserLocale } from "./i18n/locale";

export interface TourStep {
  target: string;
  detailTarget?: string;
  pt: string;
  en: string;
}

export const tours = {
  home: [
    { target: ".in-retomar, .retomar-canvas, .retomar-trabalho", pt: "Use o destaque do Início para retomar uma Change ou voltar ao trabalho que você estava fazendo.", en: "Use the Home highlight to resume a Change or return to the work you were doing." },
    { target: ".in-comecar, .primeiros-passos", pt: "Use os atalhos para buscar conhecimento ou abrir o Grafo. Em um projeto vazio, comece registrando um fato com sua fonte.", en: "Use the shortcuts to search for knowledge or open the Graph. In an empty project, start by recording a fact with its source." },
  ],
  search: [
    { target: "input[type='search']", pt: "Digite um tema ou termo que você quer investigar. No exemplo, tente buscar por frete.", en: "Enter a topic or term to investigate. In the example, try searching for shipping." },
    { target: ".pb-facetas", pt: "Filtre os resultados por tipo de objeto ou pelas outras facetas disponíveis.", en: "Narrow the results by object type or any of the available filters." },
    { target: ".pb-lista a, .pb-lista button", pt: "Abra um resultado para ler o contexto ou continuar a exploração na aba correspondente.", en: "Open a result to read its context or continue exploring in the corresponding tab." },
  ],
  graph: [
    { target: ".grafo-barra", pt: "Busque um nó pela barra do Grafo ou selecione um ponto no mapa.", en: "Search for a node using the Graph toolbar, or select a point on the map." },
    { target: ".grafo-inspector, .previa-no", pt: "No detalhe do nó, abra uma relação para seguir até outro objeto e entender a ligação.", en: "In the node details, open a relationship to follow it to another object and understand the connection." },
    { target: "[id^='fontes-'], .previa-no", pt: "Abra as fontes no detalhe do nó para conferir de onde a informação veio.", en: "Open Sources in the node details to see where the information came from." },
  ],
  canvas: [
    { target: ".cartao-canvas", detailTarget: ".leitor h1", pt: "Na Biblioteca, abra um Canvas pelo título para ler a explicação de um tema.", en: "In the Library, open a Canvas by its title to read an explanation of a topic." },
    { target: ".canvas-filtros", detailTarget: ".leitor article, .leitor h1", pt: "No Canvas, selecione um nó mostrado na explicação. Use a prévia para ler o contexto ou abrir o nó no Grafo.", en: "In the Canvas, select a node shown in the explanation. Use its preview to read the context or open it in the Graph." },
  ],
  tasks: [
    { target: ".pt-cartao", detailTarget: "h1", pt: "Abra um Trabalho para ver os objetos que registram o contexto daquela atividade.", en: "Open a work item to see the objects that record its context." },
    { target: ".pt-filtros", detailTarget: "a[href*='/changes/']", pt: "No relatório do Trabalho, abra uma Change vinculada para conferir o que está sendo alterado.", en: "In the work item report, open a linked Change to see what is being updated." },
  ],
  changes: [
    { target: ".ch-controles", detailTarget: ".ch-hero", pt: "Abra uma Change e confira o estado no cabeçalho. Use os filtros da lista para encontrar Changes em uma fase específica.", en: "Open a Change and check its status in the header. Use the list filters to find Changes in a particular phase." },
    { target: ".ch-resultados", detailTarget: "a[href*='req='], .ch-hero", pt: "Leia os requisitos e cenários para entender o comportamento que a Change propõe.", en: "Read the requirements and scenarios to understand the behavior the Change proposes." },
    { target: ".ch-resultados", detailTarget: ".ch-proximo", pt: "Abra Próximo passo para ver o que já pode avançar e quais pendências precisam ser resolvidas.", en: "Open Next step to see what can proceed and which items need attention." },
  ],
  reviews: [
    { target: ".reviews-filter", detailTarget: ".reviews-back", pt: "Filtre o histórico por estado para localizar uma revisão de código salva.", en: "Filter the history by status to find a saved code review." },
    { target: ".reviews-index", detailTarget: ".reviews-finding, .reviews-perspectives", pt: "Abra a revisão e selecione um achado para ver a observação, a evidência e a validação disponível.", en: "Open a review and select a finding to see the observation, its evidence and any available validation." },
  ],
  roadmap: [
    { target: ".rm-filtros", pt: "Use os filtros do Roadmap para localizar Changes no estado que você quer acompanhar.", en: "Use the Roadmap filters to find Changes in the status you want to track." },
    { target: ".rm-raiz", pt: "Selecione uma Change no Roadmap para ver sua posição e dependências. Abra o detalhe para investigar o próximo passo.", en: "Select a Change in the Roadmap to see its position and dependencies. Open its details to investigate the next step." },
  ],
  specs: [
    { target: ".ch-controles", detailTarget: ".ch-hero-spec", pt: "Busque uma Spec por título ou capacidade e abra a versão vigente.", en: "Find a Spec by title or capability and open the current version." },
    { target: ".ch-lista-specs", detailTarget: ".ch-requisito, .ch-hero-spec", pt: "Abra um requisito e leia seus cenários para conferir o comportamento esperado.", en: "Open a requirement and read its scenarios to check the expected behavior." },
  ],
  pending: [
    { target: "[role='tablist']", pt: "Separe itens vencidos e suspeitos pelas abas da fila. Quando houver pendências, filtre também pela causa.", en: "Use the queue tabs to separate expired and suspect items. When items are available, you can also filter by cause." },
    { target: "[role='tabpanel']", pt: "Abra a revisão de um item, leia a causa e compare a evidência com a fonte antes de registrar a decisão.", en: "Open an item for review, read the cause and compare the evidence with its source before recording a decision." },
  ],
  journal: [
    { target: ".journal-period", pt: "Escolha o período para encontrar os eventos da época que você quer investigar.", en: "Choose a time range to find events from the period you want to investigate." },
    { target: ".journal-toolbar", pt: "Busque um evento ou filtre a lista para localizar a alteração.", en: "Search for an event or filter the list to find the change." },
    { target: ".diario-seguindo, .journal-preview", pt: "Abra um evento e use a opção de seguir o objeto para acompanhar outras mudanças nele.", en: "Open an event and follow its object to see other changes to it." },
  ],
} satisfies Record<string, TourStep[]>;

export type TourId = keyof typeof tours;

export function tourCopy() {
  return browserLocale() === "en-US" ? {
    open: "Tutorial for this tab", title: (tab: string) => `How to use ${tab}`,
    index: "Other tutorials", all: "View other tutorials", browse: "Choose a tab to open its tutorial.",
    step: (current: number, total: number) => `Step ${current} of ${total}`,
    close: "Close tutorial", previous: "Back", next: "Next", finish: "Finish",
    done: "Tutorial complete", example: "First steps", practice: "Practice in First steps",
    exampleDescription: "Open the example project to practice with a fictional shop.",
  } : {
    open: "Tutorial desta aba", title: (tab: string) => `Como usar ${tab}`,
    index: "Outros tutoriais", all: "Ver outros tutoriais", browse: "Escolha uma aba para abrir seu tutorial.",
    step: (current: number, total: number) => `Passo ${current} de ${total}`,
    close: "Fechar tutorial", previous: "Voltar", next: "Avançar", finish: "Concluir",
    done: "Tutorial concluído", example: "Primeiros passos", practice: "Praticar em Primeiros passos",
    exampleDescription: "Abra o projeto de exemplo para praticar com uma loja fictícia.",
  };
}
