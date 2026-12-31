const canvas = document.querySelector("canvas");
const graph = canvas.parentNode;
const buttons = [...graph.querySelectorAll("button[data-index]")];
const info = graph.querySelector("output");
const pt = document.documentElement.lang === "pt-BR";
const notes = pt
  ? [
      "O arquivo que processa a cobrança mudou. Revise a regra vinculada.",
      "O ID do pedido identifica o pagamento mesmo após recarregar a página.",
      "Na loja de exemplo, repetir um pagamento deve gerar uma única cobrança.",
      "O checkout pode reenviar o pedido se a conexão cair.",
      "Os testes comparam duas tentativas do mesmo pedido com dois pedidos distintos.",
    ]
  : [
      "The file that processes charges changed. Review the linked rule.",
      "The order ID identifies the payment even after a page reload.",
      "In the sample shop, retrying a payment should produce a single charge.",
      "Checkout can resend the order if the connection drops.",
      "The tests compare two attempts on one order with two separate orders.",
    ];
const story = document.querySelector(".story");
const stage = story.querySelector(".stage");
const timeline = story.querySelector(".timeline");
const copies = [...story.querySelectorAll(".copy")];
const links = [...timeline.querySelectorAll("nav a")];
const next = timeline.querySelector(".next");
const motion = timeline.querySelector(".motion");
const results = pt
  ? [
      "Decisão · A chave vem do ID do pedido e sobrevive ao recarregamento.",
      "Em revisão · A fonte services/payments/charge.py mudou.",
      "Canvas · O pedido já tem uma chave. O código devolve a cobrança salva sem chamar a operadora.",
      "Revisão 1 · PASS retry-charges-once · PASS new-order-is-charged",
    ]
  : [
      "Decision · The order ID survives a reload and supplies the payment key.",
      "Review required · The source services/payments/charge.py changed.",
      "Canvas · A known key returns the saved charge without calling the payment processor.",
      "Revision 1 · PASS retry-charges-once · PASS new-order-is-charged",
    ];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let paused = reduced.matches,
  active = -1,
  chapter = -1,
  scene,
  progress = 0;
function select(i) {
  active = i;
  buttons.forEach((b, k) => b.setAttribute("aria-expanded", k === active));
  info.hidden = i === -1;
  const action = copies[chapter]?.querySelector(".inspect");
  const inspecting = action?.dataset.node === String(i);
  if (action) action.setAttribute("aria-expanded", inspecting);
  info.textContent = inspecting ? results[chapter - 1] : notes[i] || "";
  scene?.update(progress, paused, active);
}
buttons.forEach((b, i) => (b.onclick = () => select(i === active ? -1 : i)));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") select(-1);
});
document.querySelector(".menu nav").onclick = (e) => {
  if (e.target.closest("a")) document.querySelector(".menu").open = false;
};
document.querySelector(".ctas .secondary").onclick = () => {
  const video = document.querySelector("video");
  video.play().catch(() => video.focus());
};
const tour = timeline.querySelector(".tour");
const dialog = graph.querySelector("dialog");
const zoom = graph.querySelector(".zoom");
const screens = [...dialog.querySelectorAll("img")];
let flying = false,
  tick = 0;
function setTour(on) {
  flying = on;
  tour.setAttribute("aria-pressed", String(on));
  const caption = on
    ? pt
      ? "Parar tour"
      : "Stop tour"
    : pt
      ? "Tour guiado"
      : "Guided tour";
  tour.querySelector("span").textContent = caption;
  tour.setAttribute("aria-label", caption);
  cancelAnimationFrame(tick);
  if (!on) return;
  paused = false;
  controls();
  const start = performance.now();
  const from = progress > 3.9 ? 0 : progress;
  function fly(now) {
    if (!flying) return;
    const elapsed = (now - start) / 1000;
    const step = Math.floor(elapsed / 8);
    const u = Math.max(0, ((elapsed % 8) - 4) / 4);
    const target = Math.min(4, from + step + u * u * (3 - 2 * u));
    window.scrollTo(
      0,
      story.getBoundingClientRect().top +
        scrollY -
        head() +
        (travel() * target) / 4,
    );
    if (target >= 4) setTour(false);
    else tick = requestAnimationFrame(fly);
  }
  tick = requestAnimationFrame(fly);
}
tour.onclick = (e) => {
  e.preventDefault();
  setTour(!flying);
};
tour.onkeydown = (e) => {
  if (e.key === " ") {
    e.preventDefault();
    tour.click();
  }
};
function stop() {
  if (flying) setTour(false);
}
for (const event of ["wheel", "touchstart", "keydown", "pointerdown"])
  window.addEventListener(
    event,
    (e) => {
      if (!tour.contains(e.target)) stop();
    },
    { passive: true },
  );
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
});
function enlarge() {
  if (chapter < 1) return;
  stop();
  screens.forEach((img, i) => (img.hidden = i !== chapter - 1));
  dialog.showModal();
}
zoom.onclick = (e) => {
  e.preventDefault();
  enlarge();
};
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close();
};
const head = () => parseFloat(getComputedStyle(stage).top);
const travel = () => story.offsetHeight - stage.offsetHeight;
function go(i) {
  const top =
    story.getBoundingClientRect().top +
    scrollY -
    head() +
    (travel() * i) / (copies.length - 1);
  window.scrollTo({ top, behavior: paused ? "instant" : "smooth" });
}
links.forEach(
  (link, i) =>
    (link.onclick = (e) => {
      e.preventDefault();
      go(i);
    }),
);
next.onclick = (e) => {
  e.preventDefault();
  go((chapter + 1) % copies.length);
};
story.querySelectorAll(".inspect").forEach(
  (a) =>
    (a.onclick = (e) => {
      e.preventDefault();
      const index = Number(a.dataset.node);
      select(index === active ? -1 : index);
    }),
);
function sync() {
  const p =
    Math.min(
      1,
      Math.max(0, (head() - story.getBoundingClientRect().top) / travel()),
    ) *
    (copies.length - 1);
  const current = Math.round(p);
  progress = paused ? current : p;
  if (chapter !== current) {
    chapter = current;
    zoom.hidden = chapter === 0;
    graph.dataset.chapter = chapter;
    select(-1);
    links.forEach((link, i) => {
      if (i === chapter) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    });
    copies.forEach((copy, i) => (copy.inert = i !== chapter));
    const focus = Number(
      copies[chapter].querySelector(".inspect")?.dataset.node ?? 2,
    );
    buttons.forEach((b, i) => b.toggleAttribute("data-highlight", i === focus));
    next.lastChild.textContent =
      chapter === 0
        ? pt
          ? "Role para explorar"
          : "Scroll to explore"
        : chapter === 4
          ? pt
            ? "Voltar ao início"
            : "Restart"
          : pt
            ? "Continuar"
            : "Continue";
    next.firstElementChild.style.transform =
      chapter === 4 ? "rotate(180deg)" : "";
  }
  copies.forEach((copy, i) => {
    const d = Math.max(-1, Math.min(1, i - progress));
    copy.style.opacity = Math.min(1, Math.max(0, 2.35 - Math.abs(d) * 5.25));
    copy.style.translate = "0 " + d * 105 + "px";
    copy.style.visibility = i !== chapter ? "hidden" : "visible";
  });
  scene.update(progress, paused, active);
}
function controls() {
  motion.setAttribute("aria-pressed", paused);
  motion.setAttribute(
    "aria-label",
    paused
      ? pt
        ? "Retomar animação"
        : "Resume motion"
      : pt
        ? "Pausar animação"
        : "Pause motion",
  );
  sync();
}
motion.onclick = (e) => {
  e.preventDefault();
  paused = !paused;
  controls();
};
motion.onkeydown = (e) => {
  if (e.key === " ") {
    e.preventDefault();
    motion.click();
  }
};
reduced.onchange = () => {
  paused = reduced.matches;
  controls();
};
if (canvas.getContext("webgl2", { alpha: true, antialias: true })) {
  const { createScene } = await import("./scene.js");
  scene = createScene(canvas, buttons, screens, enlarge, select);
  story.classList.add("enhanced");
  timeline.hidden = false;
  setTour(false);
  controls();
  window.addEventListener("scroll", sync, { passive: true });
  window.addEventListener("resize", sync);
}
