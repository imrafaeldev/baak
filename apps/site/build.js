import { build } from "esbuild";
import { chapters } from "./story.js";
import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { content } from "./content.js";

const env = process.env;
const origin = new URL(
  env.SITE_URL ||
    (env.VERCEL_PROJECT_PRODUCTION_URL
      ? "https://" + env.VERCEL_PROJECT_PRODUCTION_URL
      : "http://localhost:4173"),
).origin;
if (env.VERCEL_ENV === "production" && !origin.startsWith("https://"))
  throw Error("Set SITE_URL to the public HTTPS origin");
const read = (file) => readFileSync(file, "utf8");
const repo = read("../../README.md").match(
  /\[latest\]: (https:\/\/github\.com\/[^\s]+)\/releases\/latest/,
)[1];
const write = (path, data) => writeFileSync("dist/" + path, data);
const svg = (name, brand = false) =>
  read(
    "node_modules/" +
      (brand ? "@lobehub/icons-static-svg" : "lucide-static") +
      "/icons/" +
      name +
      ".svg",
  )
    .replace("<svg", '<svg aria-hidden="true"')
    .replace(/<title>.*?<\/title>/, "");
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
const acid = read("../web/src/themes.css").match(
  /:root\[data-tema="acido"\][^{]*(\{[^}]+\})/,
)[1];
write("style.css", ":root " + acid + "\n" + read("style.css"));
for (const file of [
  "fonts/display.woff2",
  "fonts/regular.woff2",
  "fonts/medium.woff2",
  "fonts/semibold.woff2",
  "fonts/mono.woff2",

  "../web/public/icon.svg",
])
  copyFileSync(file, "dist/" + file.split("/").pop());
copyFileSync("node_modules/lucide-static/LICENSE", "dist/lucide-license.txt");
await build({
  entryPoints: ["graph.js"],
  bundle: true,
  minify: true,
  format: "esm",
  outfile: "dist/graph.js",
});
copyFileSync("node_modules/three/LICENSE", "dist/three-license.txt");
const urls = [];
let summary = "# Baak\n\n";
for (const lang of ["en", "pt-BR"]) {
  const pt = lang !== "en",
    t = (a, b) => (pt ? b : a);
  const { posts, faq, workflow } = content(t);
  const root = t("/", "/pt-br/"),
    other = t("/pt-br/", "/");
  const docs = repo + "/blob/main/docs/";
  const guide = docs + "quickstart." + lang + ".md";
  const download = repo + "/releases/latest";
  const logo =
    '<a class="logo" href="' +
    root +
    '">' +
    read("../web/public/icon.svg")
      .replace("<svg", '<svg aria-hidden="true"')
      .replace("0 0 512 512", "106 115 300 300")
      .replace(/<rect.*\/>/, "") +
    "Baak</a>";
  const nav = `<a href="${root}#workflow">${t("Product", "Produto")}</a><a href="${root}blog/">Blog</a><a href="${guide}">Docs ${svg("arrow-up-right")}</a><a href="${root}#faq">FAQ</a>`;
  const screens = [
    "graph-3d." + lang + ".webp",
    "graph-" + lang + ".webp",
    "canvas." + lang + ".webp",
    "change." + lang + ".webp",
  ];
  for (const file of [...screens, "baak-features." + lang + ".mp4"])
    copyFileSync("../../docs/assets/" + file, "dist/" + file);
  const links = posts
    .map(
      (p) =>
        `<a class="post" href="${root}blog/${p.slug}/"><h3>${p.title}</h3>${svg("arrow-up-right")}</a>`,
    )
    .join("");
  function page(path, title, desc, body, extra = []) {
    const url = origin + root + path;
    urls.push(url);
    const ld = [
      {
        "@type": "WebSite",
        "@id": origin + "/#site",
        url: origin + "/",
        name: "Baak",
      },
      {
        "@type": "WebPage",
        url,
        name: title,
        description: desc,
        inLanguage: lang,
        isPartOf: { "@id": origin + "/#site" },
      },
      ...extra,
    ];
    const image = origin + "/graph-3d." + lang + ".webp";
    mkdirSync("dist" + root + path, { recursive: true });
    write(
      root + path + "index.html",
      `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${title}</title><meta name="description" content="${desc}">
 <link rel="canonical" href="${url}">
 ${["en", "pt-BR", "x-default"].map((l) => `<link rel="alternate" hreflang="${l}" href="${origin}${l === "pt-BR" ? "/pt-br/" : "/"}${path}">`).join("")}
 ${env.VERCEL_ENV === "preview" ? '<meta name="robots" content="noindex">' : ""}
 <meta property="og:type" content="${extra[0]?.["@type"] === "BlogPosting" ? "article" : "website"}"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:url" content="${url}"><meta property="og:image" content="${image}"><meta property="og:locale" content="${t("en_US", "pt_BR")}"><meta name="twitter:card" content="summary_large_image">
 <link rel="icon" href="/icon.svg"><link rel="preload" href="/display.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/regular.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/style.css">
 <script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": ld })}</script></head>
 <body><header><div class="wrap">${logo}<nav>${nav}</nav><div class="actions"><a href="${other + path}" lang="${t("pt-BR", "en")}" aria-label="${t("Português do Brasil", "English")}">${svg("globe")}${t("PT", "EN")}</a><a class="git" href="${repo}">${svg("github", true)}GitHub</a><a class="btn" href="${download}">${t("Download", "Baixar")} ${svg("download")}</a><details class="menu"><summary aria-label="Menu">${svg("menu")}</summary><nav>${nav}</nav></details></div></div></header>
 <main class="wrap">${body}</main><footer><div class="wrap">${logo}<a href="${repo}">GitHub</a><a href="${docs}faq.${lang}.md">${t("Privacy", "Privacidade")}</a><a href="${repo}/blob/main/LICENSE">MIT</a></div></footer></body></html>`,
    );
  }
  const steps = chapters(t);
  const labels = [
    ["file-code-2", "charge.py", 27, 29],
    ["git-branch", t("Decision", "Decisão"), 76, 22],
    ["box", t("Payments", "Pagamentos"), 52, 48],
    ["workflow", t("Checkout", "Checkout"), 23, 71],
    ["circle-check", t("Tests", "Testes"), 78, 73],
  ];
  page(
    "",
    t(
      "Baak — Engineering knowledge for software teams",
      "Baak — Plataforma de conhecimento de engenharia de software",
    ),
    faq[0][1],
    `
 <section class="story" id="story"><div class="stage">
<div class="hero"><div class="copy" id="chapter-0"><h1>${t("Connect what your<br>system does to<br><em>what you change.</em>", "Conecte o que<br>o sistema faz<br><em>ao que você muda.</em>")}</h1>
 <p>${t("With Baak, your team can trace a decision back to code, define what should change and see which tests support the result.", "Com o Baak, sua equipe rastreia decisões até o código, define o que deve mudar e confere quais testes comprovam o resultado.")}</p>
 <div class="ctas"><a class="btn" href="${download}">${svg("download")}${t("Download Baak", "Baixar Baak")}</a><a class="btn secondary" href="#product">${svg("circle-play")}${t("Watch demo", "Ver demo")}</a></div>
 <small>${svg("code-xml")}${t("Open source", "Código aberto")} <i></i> MIT <i></i> Linux, macOS &amp; Windows</small></div>
 ${steps
   .slice(1)
   .map(
     (
       [name, title, description, index],
       i,
     ) => `<div class="copy chapter" id="chapter-${i + 1}"><h2>${title}</h2><p>${description}</p>
 <div class="ctas"><a class="btn inspect" data-node="${index}" href="#node-${index}">${svg(labels[index][0])}${[t("Read decision", "Ver decisão"), t("Inspect source", "Ver fonte"), t("Trace the flow", "Ver fluxo"), t("See tests", "Ver testes")][i]}</a>${i === 3 ? `<a class="btn secondary" href="${download}">${svg("download")}${t("Download", "Baixar")}</a>` : ""}</div></div>`,
   )
   .join("")}
 <div class="graph"><canvas aria-hidden="true"></canvas>${labels.map(([icon, label, x, y], i) => `<button id="node-${i}" style="left:${x}%;top:${y}%" aria-expanded="false" data-index="${i}">${svg(icon)}${label}</button>`).join("")}
 <output hidden></output>
 <a class="zoom" href="#screen" hidden>${svg("expand")}${t("Enlarge", "Ampliar")}</a>
 <dialog id="screen"><form method="dialog"><button aria-label="${t("Close", "Fechar")}">${svg("x")}</button></form>${screens.map((src, i) => `<img hidden src="/${src}" alt="Baak · ${[t("3D graph", "Grafo 3D"), t("Rule under review", "Regra em revisão"), "Canvas", t("Evidence", "Evidência")][i]}">`).join("")}</dialog></div></div>
 <div class="timeline" hidden>
 <a class="next" href="#chapter-1">${svg("arrow-down")}${t("Scroll to explore", "Role para explorar")}</a>
 <nav aria-label="${t("Chapters", "Capítulos")}">${steps.map(([name], i) => `<a href="#chapter-${i}" aria-label="${name}"><span>${name}</span></a>`).join("")}</nav>
 <a class="tour" href="#story" role="button">${svg("route")}<span>${t("Guided tour", "Tour guiado")}</span></a>
 <a class="motion" href="#story" role="button" aria-label="${t("Pause motion", "Pausar animação")}">${svg("pause")}${svg("play")}</a>
 </div></div></section><script type="module" src="/graph.js"></script>
 <section class="block" id="workflow"><h2>${t("From a rule to the evidence", "Da regra à evidência")}</h2>
 <p>${t("Explore the graph or use Canvas to explain a decision, even before there is work to plan. When your team decides to change a rule, keep the reasoning alongside the tests.", "Você pode explorar o grafo ou explicar uma decisão no Canvas sem abrir uma tarefa. Quando a equipe decide mudar uma regra, o Baak mantém o motivo da mudança junto dos testes.")}</p>
 <dl>${workflow.map(([q, a]) => `<div><dt>${q}</dt><dd>${a}</dd></div>`).join("")}</dl>
 <p><a class="inline" href="${repo}/blob/main/scripts/demo_shop.py">${t("Inspect the sample code and tests", "Consultar o código e os testes da loja")} ${svg("arrow-up-right")}</a></p>
 <a class="inline" href="${docs}concepts.${lang}.md">${t("Explore Baak concepts", "Conheça os conceitos do Baak")} ${svg("arrow-up-right")}</a></section>
 <div class="agents"><span>${t("Works with", "Funciona com")}</span>${[
   ["claude", "Claude Code"],
   ["openai", "Codex"],
   ["cursor", "Cursor"],
   ["opencode", "OpenCode"],
   ["mcp", "MCP"],
 ]
   .map(
     ([id, name]) => `<a href="${root}blog/mcp/">${svg(id, true)}${name}</a>`,
   )
   .join("")}</div>
 <section class="block" id="product"><h2>${t("See Baak in action", "Veja o Baak em ação")}</h2><p>${faq[0][1]}</p>
 <video controls playsinline preload="none" aria-label="${t("Sample shop walkthrough, silent", "Demonstração da loja, sem áudio")}" poster="/graph-3d.${lang}.webp" src="/baak-features.${lang}.mp4"></video>
 <p>${t("Explore dependencies in the graph, explain a payment in Canvas and see how the team plans changes on the roadmap.", "Explore as dependências no grafo, explique uma cobrança no Canvas e veja como a equipe organiza as mudanças no roadmap.")}</p><a class="inline" href="${guide}">${t("Get started with Baak", "Primeiros passos com o Baak")} ${svg("arrow-up-right")}</a></section>
 <section class="block"><h2>${t("From the blog", "No blog")}</h2>${links}</section>
 <section class="block" id="faq"><h2>${t("Frequently asked questions", "Perguntas frequentes")}</h2>${faq.map(([q, a]) => `<details><summary>${q}${svg("plus")}</summary><p>${a}</p></details>`).join("")}</section>`,
    [
      {
        "@type": "SoftwareApplication",
        name: "Baak",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Linux, macOS, Windows",
        downloadUrl: download,
        license: repo + "/blob/main/LICENSE",
        description: faq[0][1],
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
      {
        "@type": "FAQPage",
        mainEntity: faq.map(([name, text]) => ({
          "@type": "Question",
          name,
          acceptedAnswer: { "@type": "Answer", text },
        })),
      },
    ],
  );
  page(
    "blog/",
    t(
      "Baak Blog — Software decisions, specs and evidence",
      "Blog do Baak — Decisões, especificações e evidências",
    ),
    t(
      "Trace rules to code, verify changes and share project knowledge through MCP with examples from a sample shop.",
      "Aprenda a rastrear regras até o código, verificar mudanças e compartilhar o conhecimento do projeto via MCP na loja de exemplo.",
    ),
    `<article><h1>${t("Baak Blog", "Blog do Baak")}</h1>${links}</article>`,
  );
  summary +=
    "## " + lang + "\n\n" + faq[0][1] + "\n\n- [Baak](" + origin + root + ")\n";
  for (const p of posts) {
    const path = "blog/" + p.slug + "/";
    summary += "- [" + p.title + "](" + origin + root + path + ")\n";
    page(
      path,
      p.title + " | Baak",
      p.intro,
      `<article><a class="inline" href="${root}blog/">${svg("arrow-left")} Blog</a><h1>${p.title}</h1><p>${p.intro}</p>${p.steps.map(([h, text, cmd]) => `<h2>${h}</h2><p>${text}</p>${cmd ? `<pre><code>${cmd}</code></pre>` : ""}`).join("")}<a class="inline" href="${p.source === "README" ? repo + (pt ? "/blob/main/README.pt-BR.md" : "") : guide}">${t("Source", "Fonte")} · Baak ${p.source}${svg("arrow-up-right")}</a></article>`,
      [
        {
          "@type": "BlogPosting",
          headline: p.title,
          description: p.intro,
          url: origin + root + path,
          inLanguage: lang,
          author: { "@type": "Organization", name: "Baak", url: repo },
        },
      ],
    );
  }
}
write(
  "robots.txt",
  "User-agent: *\nAllow: /\nSitemap: " + origin + "/sitemap.xml\n",
);
write("llms.txt", summary);
write(
  "sitemap.xml",
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    urls.map((url) => "<url><loc>" + url + "</loc></url>").join("") +
    "</urlset>",
);
