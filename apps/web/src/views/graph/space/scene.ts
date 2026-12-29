// A cena do espaço 3D, fora do React: quem monta a tela diz o que mostrar (`show`, `mark`, `at`…) e recebe os gestos.
// Cada objeto tem um destino; molas o levam até lá. Abrir desdobra o mapa 2D no espaço, focar traz os vizinhos para
// perto e o tempo faz cada objeto nascer no dia dele, sempre pelo mesmo movimento.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { cssToken } from "../../../theme";
import type { SpaceData } from "./data";
import { crown, layoutSpace, onSphere, wheel } from "./layout";
import { COLUMNS, dustMaterial, FIBER_STEPS, fiberMaterial, floorMaterial, haloMaterial, nebulaMaterial, ROWS, sharedUniforms, skyMaterial, tokenMaterial } from "./shaders";
import { ATLAS, iconAtlas, noiseTexture, tokenGeometry } from "./shapes";

export type Level = { kind: "all" } | { kind: "community"; at: number } | { kind: "node"; at: number };
/** margens cobertas por painéis, em pixels: a cena se centraliza no que sobra */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
}
export interface SceneHandlers {
  node: (i: number) => void;
  community: (c: number) => void;
  /** toque no vazio */
  empty: () => void;
  /** a pessoa pegou a câmera */
  grab: () => void;
  /** instante mostrado (dia mais fração) enquanto o tempo corre; `done` ao chegar a hoje */
  time: (t: number, done: boolean) => void;
  lost: () => void;
}
export type SpaceScene = ReturnType<typeof createScene>;

const FOV = 42;
const HALF = Math.tan((FOV * Math.PI) / 360);
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** O nome em até duas linhas, como na tela; o que não couber termina em reticências. */
function twoLines(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const fits = (part: string) => ctx.measureText(part).width <= width;
  if (fits(text)) return [text];
  let cut = text.length - 1;
  while (cut > 1 && !fits(text.slice(0, cut))) cut--;
  const gap = text.lastIndexOf(" ", cut);
  const end = gap > 0 ? gap : cut;
  let rest = text.slice(end).trim();
  if (!fits(rest)) {
    while (rest.length > 1 && !fits(`${rest}…`)) rest = rest.slice(0, -1);
    rest = `${rest.trimEnd()}…`;
  }
  return [text.slice(0, end), rest];
}

export function createScene(
  host: HTMLElement,
  data: SpaceData,
  opts: { mobile: boolean; reduced: boolean; capture?: { width: number; height: number; density: number } },
  on: SceneHandlers,
) {
  const { nodes, edges, communities } = data;
  const { mobile, reduced, capture } = opts;
  const count = nodes.length;
  const space = layoutSpace(data, mobile);

  // ---------------------------------------------------------------- estado de cada objeto

  const spot = new Float32Array(count * 3); // onde está
  const speed = new Float32Array(count * 3);
  const goal = new Float32Array(count * 3); // para onde vai
  const wait = new Float32Array(count); // segundos até partir
  const scale = new Float32Array(count);
  const scaleGoal = new Float32Array(count);
  const dim = new Float32Array(count);
  const dimGoal = new Float32Array(count);
  const heat = new Float32Array(count);
  const heatGoal = new Float32Array(count);
  const aim = new Float32Array(count);
  const seed = Float32Array.from(nodes, (_, i) => (i * 0.61803398875) % 1);
  // muitos halos juntos somam luz demais: quem mora numa comunidade cheia brilha menos
  const aura = Float32Array.from(nodes, (n) => Math.min(1, Math.sqrt(16 / Math.max(1, communities[n.community]?.members.length ?? 1))));
  const tint = nodes.map(() => new THREE.Color());
  const stress = new Float32Array(edges.length);
  const stressGoal = new Float32Array(edges.length);
  const veil = new Float32Array(communities.length * 2);
  const veilGoal = new Float32Array(communities.length);

  let level: Level = { kind: "all" };
  let folded = !reduced && !capture;
  let hover = -1;
  let marked: Set<number> | null = null;
  let seat = 0; // vizinho à frente na roda (celular)
  let clock: number | null = capture ? -1 : null; // dia mostrado; null: hoje, com tudo
  let playing = false;
  let stiff = 3.1;
  const frameOf = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), front: new THREE.Vector3(0, 0, 1) };

  // o plano do mapa 2D, na escala do espaço
  const box = new THREE.Box2();
  for (const n of nodes) if (n.flat) box.expandByPoint(new THREE.Vector2(n.flat.x, n.flat.y));
  const middle = box.isEmpty() ? new THREE.Vector2() : box.getCenter(new THREE.Vector2());
  const size = box.isEmpty() ? new THREE.Vector2(1, 1) : box.getSize(new THREE.Vector2());
  const shrink = (space.extent * 1.7) / Math.max(1, size.length());
  const flat = (i: number, k: number) => {
    const f = nodes[i].flat;
    if (!f) return k === 2 ? 0 : space.home[i * 3 + k] * 0.8;
    return k === 0 ? (f.x - middle.x) * shrink : k === 1 ? (middle.y - f.y) * shrink : 0;
  };

  // ---------------------------------------------------------------- WebGL

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NoToneMapping;
  // sem placa de vídeo o navegador desenha pelo processador: a cena já nasce leve
  const gl = renderer.getContext();
  const about = gl.getExtension("WEBGL_debug_renderer_info");
  const soft = /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(about ? about.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
  // o arquivo é desenhado fora do tempo real: sai sempre na resolução pedida, mesmo sem placa de vídeo
  let density = capture ? capture.density : soft ? 0.5 : Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(density);
  const canvas = renderer.domElement;
  host.append(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 6000); // a que a pessoa move
  const eye = camera.clone(); // a que desenha: acompanha com paralaxe
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !reduced;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = mobile ? 0.75 : 0.6;
  controls.zoomToCursor = !mobile;
  controls.minDistance = 7;

  const lines = Math.max(1, Math.ceil(count / COLUMNS));
  const cells = new Float32Array(COLUMNS * lines * ROWS * 4);
  const state = new THREE.DataTexture(cells, COLUMNS, lines * ROWS, THREE.RGBAFormat, THREE.FloatType);
  const types = [...new Set(nodes.map((n) => n.type))].sort();
  const icons = iconAtlas(types, wake);
  const noise = noiseTexture();
  const shared = sharedUniforms(state, noise, icons);
  const trash: { dispose: () => void }[] = [state, icons, noise, renderer, controls];

  function add(geometry: THREE.BufferGeometry, material: THREE.Material, order: number, kind: "mesh" | "points" = "mesh") {
    const object = kind === "points" ? new THREE.Points(geometry, material) : new THREE.Mesh(geometry, material);
    object.frustumCulled = false;
    object.renderOrder = order;
    scene.add(object);
    trash.push(geometry, material);
    return object;
  }
  const instanced = (base: THREE.BufferGeometry, attributes: Record<string, [ArrayLike<number>, number]>, n: number) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(base.getIndex());
    for (const [name, a] of Object.entries(base.attributes)) g.setAttribute(name, a);
    for (const [name, [array, width]] of Object.entries(attributes)) g.setAttribute(name, new THREE.InstancedBufferAttribute(Float32Array.from(array), width));
    g.instanceCount = n;
    return g;
  };

  const plane = new THREE.PlaneGeometry(2, 2);
  trash.push(plane);
  const sky = skyMaterial(shared);
  add(plane.clone(), sky, -10);
  types.forEach((type, t) => {
    const own = nodes.flatMap((n, i) => (n.type === type ? [i] : []));
    const base = tokenGeometry(type);
    add(instanced(base, { index: [own, 1] }, own.length), tokenMaterial(shared, t % (ATLAS * ATLAS)), 0);
  });
  const ground = add(new THREE.PlaneGeometry(2, 2).scale(space.extent * 1.55, space.extent * 1.55, 1), floorMaterial(shared, space.extent * 1.55), 1);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = space.floor - space.extent * 0.16;
  const clouds = instanced(plane, { cloud: [space.clusters.flatMap((c) => [c.x, c.y, c.z, c.r]), 4], tone: [new Float32Array(communities.length * 3), 3], veil: [veil, 2] }, communities.length);
  communities.forEach((_, i) => (veil[i * 2 + 1] = (i * 0.754877) % 1));
  add(clouds, nebulaMaterial(shared), 2);
  const specks = mobile ? 420 : 1300;
  const dust = new THREE.BufferGeometry();
  const at = new Float32Array(specks * 3);
  const grain = new Float32Array(specks * 2);
  for (let i = 0; i < specks; i++) {
    const s = onSphere(i, specks);
    const r = space.extent * (0.3 + 2.3 * ((i * 0.569840290998) % 1));
    for (let k = 0; k < 3; k++) at[i * 3 + k] = s[k] * r;
    grain[i * 2] = (i * 0.7548776662) % 1;
    grain[i * 2 + 1] = space.extent * (0.0016 + 0.0042 * ((i * 0.382) % 1) ** 4);
  }
  dust.setAttribute("position", new THREE.BufferAttribute(at, 3));
  dust.setAttribute("grain", new THREE.BufferAttribute(grain, 2));
  add(dust, dustMaterial(shared), 3, "points");
  add(instanced(plane, { index: [nodes.map((_, i) => i), 1] }, count), haloMaterial(shared), 4);

  const ribbon = new THREE.BufferGeometry();
  ribbon.setAttribute("position", new THREE.BufferAttribute(Float32Array.from({ length: (FIBER_STEPS + 1) * 6 }, (_, i) => (i % 3 === 0 ? Math.floor(i / 6) / FIBER_STEPS : i % 3 === 1 ? (i % 6 < 3 ? -1 : 1) : 0)), 3));
  ribbon.setIndex(Array.from({ length: FIBER_STEPS }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2]).flat());
  trash.push(ribbon);
  const fibers = instanced(
    ribbon,
    {
      ends: [edges.flatMap((e) => [e.a, e.b]), 2],
      tone: [new Float32Array(edges.length * 3), 3],
      via: [
        edges.flatMap((e) => {
          const a = space.clusters[nodes[e.a].community];
          const b = space.clusters[nodes[e.b].community];
          return a && b && a !== b ? [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, 1] : [0, 0, 0, 0];
        }),
        4,
      ],
      trait: [edges.flatMap((e, i) => [e.proximity, (i * 0.61803) % 1, nodes[e.a].community === nodes[e.b].community ? 0.1 : 0.22]), 3],
      birth: [edges.map((e) => e.birth), 1],
      stress: [stress, 1],
    },
    edges.length,
  );
  add(fibers, fiberMaterial(shared), 5);

  // a cena é somada em luz linear e só depois vira cor de tela; direto na tela, brilhos sobrepostos estourariam
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: soft ? 0 : 4 }));
  // luz que transborda: só nos temas escuros e em tela grande; no celular os halos bastam
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.34, 0.7, 0.7);
  let blooming = !mobile && !soft;
  composer.addPass(new RenderPass(scene, eye));
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  trash.push(bloom, composer);

  // ---------------------------------------------------------------- cores do tema

  function recolor(isLight: boolean) {
    const set = (u: { value: THREE.Color }, token: string) => u.value.set(cssToken(token));
    shared.light.value = isLight ? 1 : 0;
    bloom.enabled = blooming && !isLight;
    set(shared.back, "--sup-0");
    set(shared.glow, "--fundo-brilho");
    set(shared.accent, "--acento");
    set(shared.accent2, "--violeta");
    set(shared.surface, "--sup-2");
    set(shared.ink, "--texto");
    set(shared.edge, isLight ? "--texto-3" : "--aresta");
    set(shared.expired, "--st-vencido");
    set(shared.suspect, "--st-suspeito");
    nodes.forEach((n, i) => tint[i].set(cssToken(n.token) || cssToken("--acento")));
    const tone = fibers.getAttribute("tone") as THREE.BufferAttribute;
    const c = new THREE.Color();
    edges.forEach((e, i) => c.set(cssToken(e.token)).toArray(tone.array, i * 3));
    tone.needsUpdate = true;
    const cloud = clouds.getAttribute("tone") as THREE.BufferAttribute;
    communities.forEach((m, i) => c.set(cssToken(m.token)).toArray(cloud.array, i * 3));
    cloud.needsUpdate = true;
    wake();
  }

  // ---------------------------------------------------------------- destinos

  const born = (i: number) => clock === null || nodes[i].birth <= clock;

  /** Recalcula para onde cada objeto vai e quanto ele aparece. */
  function direct() {
    const focus = level.kind === "node" ? level.at : -1;
    const inside = level.kind === "community" ? level.at : -1;
    const neighbors = focus >= 0 ? around(focus) : [];
    const near = new Set(neighbors);
    const about = hover >= 0 && focus < 0 ? new Set(nodes[hover].links.map((l) => l.other)) : null;
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) goal[i * 3 + k] = folded ? flat(i, k) : space.home[i * 3 + k];
      let fade = 0;
      let warm = 0;
      if (focus >= 0) fade = i === focus || near.has(i) ? 0 : 1;
      else if (inside >= 0) fade = nodes[i].community === inside ? 0 : 0.86;
      if (marked) {
        fade = marked.has(i) ? (focus >= 0 ? fade : 0) : Math.max(fade, 0.9);
        if (marked.has(i)) warm = 0.7;
      }
      if (about && i !== hover) {
        if (about.has(i)) fade = Math.min(fade, 0.1);
        else fade = Math.max(fade, 0.72);
      }
      if (i === hover) {
        warm = 1;
        fade = 0;
      }
      if (i === focus) warm = 0.8;
      dimGoal[i] = fade;
      heatGoal[i] = warm;
      const base = space.radius[i] * (folded ? 0.8 : 1) * (focus >= 0 && fade > 0.5 ? 0.5 : 1 - fade * 0.22) * (i === hover ? 1.25 : 1);
      scaleGoal[i] = born(i) ? base : 0;
      aim[i] = i === focus ? 1 : 0;
    }
    if (focus >= 0) {
      const slots = mobile ? wheel(neighbors.length, seat) : crown(neighbors.length);
      slotsNow = slots;
      const c = focus * 3;
      scaleGoal[focus] = mobile ? 3.3 : 4.4;
      neighbors.forEach((i, s) => {
        const { x, y, z, scale: grow } = slots[s];
        const { right, up, front } = frameOf;
        goal[i * 3] = goal[c] + right.x * x + up.x * y + front.x * z;
        goal[i * 3 + 1] = goal[c + 1] + right.y * x + up.y * y + front.y * z;
        goal[i * 3 + 2] = goal[c + 2] + right.z * x + up.z * y + front.z * z;
        scaleGoal[i] = grow * (mobile ? 1.7 : 2.1) * (i === hover ? 1.25 : 1);
        if (mobile && s === seat) heatGoal[i] = 0.6;
      });
    }
    // muitos fios juntos somam luz demais: cada um clareia menos
    const thread = 0.75 * Math.min(1, Math.sqrt(12 / Math.max(1, neighbors.length)));
    edges.forEach((e, i) => {
      const own = focus >= 0 ? e.a === focus || e.b === focus : hover >= 0 ? e.a === hover || e.b === hover : false;
      let s = 0;
      if (own) s = focus >= 0 && hover >= 0 ? (e.a === hover || e.b === hover ? 1 : thread * 0.45) : focus >= 0 ? thread : 1;
      else if (focus >= 0) s = near.has(e.a) && near.has(e.b) ? -0.55 : -1;
      else if (hover >= 0) s = -0.75;
      else if (inside >= 0) s = nodes[e.a].community === inside && nodes[e.b].community === inside ? 0.12 : -0.85;
      if (marked && !own) s = marked.has(e.a) && marked.has(e.b) ? Math.max(s, 0.3) : -0.9;
      stressGoal[i] = s;
    });
    communities.forEach((c, i) => {
      const share = clock === null ? 1 : c.members.filter(born).length / c.members.length;
      veilGoal[i] = folded ? 0 : (focus >= 0 ? 0.12 : inside >= 0 ? (i === inside ? 1 : 0.2) : marked ? 0.25 : 1) * share;
    });
    if (reduced) settle();
    wake();
  }
  function settle() {
    spot.set(goal);
    speed.fill(0);
    scale.set(scaleGoal);
    dim.set(dimGoal);
    heat.set(heatGoal);
    stress.set(stressGoal);
    veilGoal.forEach((v, i) => (veil[i * 2] = v));
  }

  /** Vizinhos de um objeto, sem repetir, com as relações do mesmo tipo lado a lado. */
  function around(i: number): number[] {
    const sorted = [...nodes[i].links].sort((a, b) => {
      const x = edges[a.edge];
      const y = edges[b.edge];
      return x.type < y.type ? -1 : x.type > y.type ? 1 : Number(b.out) - Number(a.out) || nodes[b.other].links.length - nodes[a.other].links.length;
    });
    return [...new Set(sorted.map((l) => l.other))];
  }

  // ---------------------------------------------------------------- câmera

  let width = 1;
  let height = 1;
  let insets: Insets = { top: 0, right: 0, bottom: 0 };
  const shift = new THREE.Vector2();
  const shiftGoal = new THREE.Vector2();
  const polar = new THREE.Spherical();
  let flight: { t: number; seconds: number; from: THREE.Vector3; to: THREE.Vector3; a: THREE.Spherical; b: THREE.Spherical; lift: number } | null = null;
  let still = 0; // segundos sem ninguém mexer
  const lean = new THREE.Vector2();
  const leanGoal = new THREE.Vector2();

  /** Tangentes do meio-ângulo visível fora dos painéis. */
  const tangents = () => ({ x: (HALF * Math.max(120, width - insets.right)) / height, y: (HALF * Math.max(120, height - insets.top - insets.bottom)) / height });

  /** Distância em que todas as esferas cabem, olhando de `dir` para `target`. */
  function reachOf(balls: { x: number; y: number; z: number; r: number }[], target: THREE.Vector3, dir: THREE.Vector3) {
    const { x: tx, y: ty } = tangents();
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const p = new THREE.Vector3();
    return balls.reduce((far, b) => {
      p.set(b.x, b.y, b.z).sub(target);
      const deep = p.dot(dir);
      return Math.max(far, deep + (Math.abs(p.dot(right)) + b.r) / tx, deep + (Math.abs(p.dot(up)) + b.r) / ty);
    }, 10);
  }

  function fly(to: THREE.Vector3, distance: number, dir: THREE.Vector3, seconds: number) {
    const a = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const b = new THREE.Spherical().setFromVector3(dir.clone().multiplyScalar(distance));
    while (b.theta - a.theta > Math.PI) b.theta -= Math.PI * 2;
    while (b.theta - a.theta < -Math.PI) b.theta += Math.PI * 2;
    const travel = controls.target.distanceTo(to);
    // viagens longas sobem antes de descer, para mostrar o caminho
    const lift = Math.min(0.55, travel / Math.max(a.radius, b.radius) / 2.4);
    flight = { t: 0, seconds: reduced ? 0 : seconds, from: controls.target.clone(), to: to.clone(), a, b, lift };
    still = 0;
    wake();
  }
  const heading = (theta: number, phi: number) => new THREE.Vector3().setFromSphericalCoords(1, phi, theta);

  /** O que a vista geral enquadra: as comunidades. O cinturão pode passar da borda, ele chega com o giro. */
  function balls() {
    const list = space.clusters.map((c) => ({ x: c.x, y: c.y, z: c.z, r: c.r + 4 }));
    if (list.length < 3) for (const i of data.loose) list.push({ x: space.home[i * 3], y: space.home[i * 3 + 1], z: space.home[i * 3 + 2], r: 3 });
    return list.length ? list : [{ x: 0, y: 0, z: 0, r: 12 }];
  }

  /** Leva a câmera ao enquadramento do nível atual. */
  function frame(seconds = 1.7) {
    polar.setFromVector3(camera.position.clone().sub(controls.target));
    const zero = new THREE.Vector3();
    if (folded) {
      const dir = new THREE.Vector3(0, 0, 1);
      const half = size.clone().multiplyScalar(shrink / 2);
      const { x, y } = tangents();
      fly(zero, Math.max(half.x / x, half.y / y) * 1.12, dir, seconds);
    } else if (level.kind === "all") {
      const dir = heading(polar.theta + (mobile ? 0.25 : 0.55), mobile ? 1.32 : 1.16);
      fly(zero, reachOf(balls(), zero, dir) * 1.02, dir, seconds);
    } else if (level.kind === "community") {
      const c = space.clusters[level.at];
      const to = new THREE.Vector3(c.x, c.y, c.z);
      // chega pelo lado de fora, para as outras ficarem ao fundo
      const out = Math.hypot(c.x, c.z) > 4 ? Math.atan2(c.x, c.z) + 0.35 : polar.theta + 0.6;
      const dir = heading(out, 1.22);
      fly(to, reachOf([{ ...c, r: c.r + (mobile ? 1 : 3) }], to, dir), dir, seconds);
    } else {
      const i = level.at * 3;
      const to = new THREE.Vector3(space.home[i], space.home[i + 1], space.home[i + 2]);
      const dir = heading(polar.theta, Math.max(1.15, Math.min(1.45, polar.phi)));
      frameOf.front.copy(dir);
      frameOf.right.crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
      frameOf.up.crossVectors(dir, frameOf.right);
      const slots = mobile ? [] : crown(around(level.at).length);
      const { x, y } = tangents();
      const reach = mobile ? Math.max(17 / x, 14.5 / y + 6) : slots.reduce((far, s) => Math.max(far, s.z + (Math.abs(s.x) + 8) / x, s.z + (Math.abs(s.y) + 7) / y), 34);
      fly(to, reach, dir, seconds);
    }
  }

  // ---------------------------------------------------------------- nomes

  interface Tag {
    el: HTMLElement;
    key: string;
    node: number;
    community: number;
    x: number;
    y: number;
    w: number;
    h: number;
    above: boolean;
    leaving: number;
  }
  const tags = new Map<string, Tag>();
  const rulers = new Map<string, number>();
  const pen = document.createElement("canvas").getContext("2d")!;
  const family = getComputedStyle(capture ? document.body : host).fontFamily;
  const measure = (text: string, font: string) => {
    const key = font + text;
    if (!rulers.has(key)) {
      pen.font = `${font} ${family}`;
      rulers.set(key, pen.measureText(text).width);
    }
    return rulers.get(key)!;
  };
  const screen = new Float32Array(count * 4); // x, y, raio e profundidade na tela
  const hubs = new Float32Array(communities.length * 4);
  const crest = new Float32Array(communities.length); // topo do que cada comunidade mostra na tela
  const probe = new THREE.Vector3();
  function project(x: number, y: number, z: number, r: number, out: Float32Array, i: number) {
    probe.set(x, y, z).applyMatrix4(eye.matrixWorldInverse);
    const deep = -probe.z;
    probe.applyMatrix4(eye.projectionMatrix);
    out[i * 4] = ((probe.x + 1) / 2) * width;
    out[i * 4 + 1] = ((1 - probe.y) / 2) * height;
    out[i * 4 + 2] = (shared.focal.value * r) / Math.max(0.1, deep);
    out[i * 4 + 3] = deep;
  }
  const order = nodes.map((_, i) => i).sort((a, b) => nodes[b].links.length - nodes[a].links.length || a - b);
  let nextTags = 0;
  let slotsNow: ReturnType<typeof wheel> = [];

  /** poucas peças: todo nome aparece, mesmo por cima de outra peça, para ninguém depender só do símbolo */
  const few = count <= 24;
  function chooseTags(now: number) {
    const wanted: { key: string; node: number; community: number; kind: string }[] = [];
    if (!folded && playing === false) {
      if (hover >= 0) wanted.push({ key: `n${hover}`, node: hover, community: -1, kind: "alvo" });
      if (level.kind === "node") {
        // no celular a folha já diz o nome do foco e do vizinho à frente
        if (level.at !== hover && !mobile) wanted.push({ key: `n${level.at}`, node: level.at, community: -1, kind: "alvo" });
        around(level.at).forEach((i, s) => {
          if (i !== hover && (!mobile || (s !== seat && slotsNow[s]?.scale > 0.75))) wanted.push({ key: `n${i}`, node: i, community: -1, kind: "vizinho" });
        });
      }
    }
    if (!folded && level.kind !== "node" && !marked && hover < 0 && !(few && communities.length === 1))
      communities.forEach((c, i) => {
        if (level.kind === "community") {
          // a comunidade aberta já tem o nome no alto; as outras só se não estiverem na frente dela
          const c = level.at * 4;
          if (i === level.at || Math.hypot(hubs[i * 4] - hubs[c], hubs[i * 4 + 1] - hubs[c + 1]) < hubs[c + 2] + hubs[i * 4 + 2]) return;
        }
        // as menores só ganham nome de perto
        if (c.members.length < 4 && hubs[i * 4 + 2] < (mobile ? 60 : 74)) return;
        // de perto, o nome da comunidade dá lugar aos nomes dos objetos dela
        if (hubs[i * 4 + 3] > 0 && hubs[i * 4 + 2] < Math.min(width, height) * 0.36 && c.members.some(born)) wanted.push({ key: `c${i}`, node: -1, community: i, kind: "comunidade" });
      });
    if (!folded && level.kind !== "node") {
      const about = hover >= 0 ? nodes[hover].links.map((l) => l.other) : null;
      for (const i of about ?? order) {
        if (dimGoal[i] > 0.4 || i === hover || scaleGoal[i] === 0) continue;
        if (!few && !marked && !about && screen[i * 4 + 2] < (mobile ? 8 : 9)) continue;
        wanted.push({ key: `n${i}`, node: i, community: -1, kind: "no" });
        if (wanted.length > 160) break;
      }
    }
    const taken: number[][] = [];
    const crowded = level.kind === "node" && slotsNow.length > 20;
    const keep = new Set<string>();
    const limit = mobile ? 14 : 34;
    for (const w of wanted) {
      if (keep.size >= limit) break;
      if (keep.has(w.key)) continue;
      const big = w.kind === "comunidade";
      const text = big ? communities[w.community].title : nodes[w.node].title;
      const font = big ? "650 15px" : w.kind === "alvo" ? "650 14px" : "550 12px";
      const room = big ? (mobile ? 170 : 230) : w.kind === "alvo" ? 240 : 158;
      const line = big ? 19 : w.kind === "alvo" ? 18 : 15;
      const wide = measure(text, font) + 4;
      const wTag = Math.min(room, wide);
      const hTag = line * (wide > room ? 2 : 1) + (big ? 16 : 0);
      const place = (above: boolean) => {
        const [ax, y] = anchor(w.node, w.community, hTag, above);
        const x = keepIn(ax, wTag);
        const box = [x - wTag / 2 - 5, y - 2, x + wTag / 2 + 5, y + hTag + 2];
        const fits = Math.abs(x - ax) <= (mobile ? 74 : 40) && y >= insets.top - 6 && y + hTag <= height - insets.bottom + 4;
        const free = w.kind === "alvo" || !taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
        return { x, y, mine: box, above, ok: fits && free };
      };
      // embaixo da peça; se outro nome já está ali, em cima. O nome fica do lado em que entrou enquanto couber.
      const was = tags.get(w.key)?.above ?? false;
      const spot = [place(was), ...(few && !big ? [place(!was)] : [])].find((p) => p.ok);
      if (!spot) continue;
      const { x, y, mine } = spot;
      // nomes não cobrem as peças em destaque; os das maiores comunidades podem, para a vista geral não ficar muda
      if (!few && (w.kind === "no" || ((mobile || crowded) && w.kind === "vizinho") || (big && w.community > 5)) && nodes.some((_, j) => j !== w.node && dimGoal[j] < 0.4 && screen[j * 4 + 2] > 5 && screen[j * 4 + 3] > 0 && inside(j, mine))) continue;
      taken.push(mine);
      keep.add(w.key);
      let tag = tags.get(w.key);
      if (!tag) {
        const el = document.createElement("span");
        el.append(document.createElement("b"));
        el.firstElementChild!.textContent = text;
        if (big) {
          const c = communities[w.community];
          const small = document.createElement("small");
          small.textContent = String(c.members.length);
          el.append(small);
          el.style.setProperty("--cor", `var(${c.token})`);
        }
        host.append(el);
        tag = { el, key: w.key, node: w.node, community: w.community, x, y, w: wTag, h: hTag, above: spot.above, leaving: 0 };
        tags.set(w.key, tag);
        void el.offsetWidth; // a entrada parte da opacidade zero
      }
      tag.w = wTag;
      tag.h = hTag;
      tag.above = spot.above;
      tag.leaving = 0;
      tag.el.className = `tag ${w.kind} visivel`;
      tag.el.style.width = `${Math.ceil(wTag) + 2}px`;
    }
    for (const tag of tags.values())
      if (!keep.has(tag.key) && !tag.leaving) {
        tag.leaving = now + 260;
        tag.el.classList.remove("visivel");
      }
  }
  const inside = (j: number, b: number[]) => {
    const x = screen[j * 4];
    const y = screen[j * 4 + 1];
    const r = screen[j * 4 + 2] * 0.8;
    return x + r > b[0] && x - r < b[2] && y + r > b[1] && y - r < b[3];
  };
  /** o nome inteiro na tela, mesmo com a peça encostada na borda */
  const keepIn = (x: number, w: number) => Math.max(w / 2 + 8, Math.min(width - insets.right - w / 2 - 8, x));
  const anchor = (node: number, community: number, h: number, above: boolean): [number, number] =>
    community >= 0
      ? [hubs[community * 4], crest[community] - 6 - h]
      : [screen[node * 4], above ? screen[node * 4 + 1] - screen[node * 4 + 2] * 1.25 - 5 - h : screen[node * 4 + 1] + screen[node * 4 + 2] * 1.25 + 5];
  function placeTags(now: number) {
    if (now > nextTags || reduced) {
      nextTags = now + 110;
      chooseTags(now);
    }
    for (const tag of tags.values()) {
      if (tag.leaving && now > tag.leaving) {
        tag.el.remove();
        tags.delete(tag.key);
        continue;
      }
      [tag.x, tag.y] = anchor(tag.node, tag.community, tag.h, tag.above);
      tag.x = keepIn(tag.x, tag.w);
      tag.el.style.transform = `translate(${tag.x.toFixed(1)}px,${tag.y.toFixed(1)}px) translateX(-50%)`;
    }
  }

  // ---------------------------------------------------------------- quadro a quadro

  let handle = 0;
  let last = 0;
  let clockSeconds = 0;
  let slow = 0;
  let disposed = false;
  function wake() {
    if (!capture && !handle && !disposed && !document.hidden) handle = requestAnimationFrame(draw);
  }
  const growthSeconds = Math.max(7, Math.min(26, data.days.length * 0.75));
  const daysPerSecond = data.days.length / growthSeconds;

  function advance(dt: number) {
    if (playing && clock !== null) {
      clock = Math.min(data.days.length, clock + dt * daysPerSecond);
      for (let i = 0; i < count; i++)
        if (scaleGoal[i] === 0 && born(i)) heat[i] = 2.4; // clarão de quem acaba de nascer
      const done = clock >= data.days.length - 1e-8;
      if (done) {
        playing = false;
        clock = null;
      }
      direct();
      on.time(done ? data.days.length : clock!, done);
    }
    const steps = Math.max(1, Math.ceil(dt / 0.02));
    const h = dt / steps;
    for (let s = 0; s < steps; s++)
      for (let i = 0; i < count; i++) {
        if (wait[i] > 0) {
          wait[i] -= h;
          continue;
        }
        for (let k = i * 3; k < i * 3 + 3; k++) {
          speed[k] += (stiff * stiff * (goal[k] - spot[k]) - 2 * stiff * speed[k]) * h;
          spot[k] += speed[k] * h;
        }
      }
    const quick = 1 - Math.exp(-dt * 7);
    for (let i = 0; i < count; i++) {
      scale[i] += (scaleGoal[i] - scale[i]) * quick;
      if (scale[i] < 0.004) scale[i] = 0;
      dim[i] += (dimGoal[i] - dim[i]) * quick;
      heat[i] += (heatGoal[i] - heat[i]) * (heat[i] > 1.01 ? 1 - Math.exp(-dt * 1.6) : quick);
    }
    for (let i = 0; i < stress.length; i++) stress[i] += (stressGoal[i] - stress[i]) * quick;
    const lazy = 1 - Math.exp(-dt * 2.2);
    for (let i = 0; i < veilGoal.length; i++) veil[i * 2] += (veilGoal[i] - veil[i * 2]) * lazy;
    shared.risen.value += ((folded ? 0 : 1) - shared.risen.value) * (reduced ? 1 : 1 - Math.exp(-dt * 2.6));
  }

  function moveCamera(dt: number) {
    if (flight) {
      flight.t = flight.seconds ? Math.min(1, flight.t + dt / flight.seconds) : 1;
      const t = ease(flight.t);
      const { a, b, from, to, lift } = flight;
      polar.set(THREE.MathUtils.lerp(a.radius, b.radius, t) * (1 + lift * Math.sin(Math.PI * t)), THREE.MathUtils.lerp(a.phi, b.phi, t), THREE.MathUtils.lerp(a.theta, b.theta, t));
      controls.target.lerpVectors(from, to, t);
      camera.position.setFromSpherical(polar).add(controls.target);
      if (flight.t >= 1) flight = null;
    }
    still += dt;
    // parada, a cena gira devagar; com um objeto em foco ela espera a leitura
    controls.autoRotate = !reduced && !flight && !folded && level.kind !== "node" && hover < 0 && (still > 1.2 || playing);
    controls.autoRotateSpeed = 0.42 * Math.min(1, (still - 1.2) / 2.5 + (playing ? 1 : 0));
    controls.update(dt);
    const follow = reduced ? 1 : 1 - Math.exp(-dt * 5);
    shift.lerp(shiftGoal, follow);
    lean.lerp(leanGoal, 1 - Math.exp(-dt * 3));
    polar.setFromVector3(camera.position.clone().sub(controls.target));
    polar.theta -= lean.x * 0.07;
    polar.phi = Math.max(0.05, Math.min(Math.PI - 0.05, polar.phi - lean.y * 0.045));
    eye.position.setFromSpherical(polar).add(controls.target);
    eye.lookAt(controls.target);
    eye.setViewOffset(width, height, shift.x, shift.y, width, height);
    eye.updateMatrixWorld();
    const reach = polar.radius;
    const deep = level.kind === "node" ? 60 : space.extent * 0.6;
    shared.fog.value.set(reach + deep * 0.35, reach + deep * 3.4 + 40);
  }

  function upload(time: number) {
    // apagado e à frente do que se olha, o objeto sai do caminho
    const reach = polar.radius;
    const clear = level.kind === "community" ? space.clusters[level.at].r : 6;
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / COLUMNS) * ROWS;
      const base = (row * COLUMNS + (i % COLUMNS)) * 4;
      // respiração: ninguém fica totalmente parado
      const breath = reduced ? 0 : 0.32 * shared.risen.value;
      const s = seed[i] * 50;
      const x = spot[i * 3] + Math.sin(time * 0.5 + s) * breath;
      const y = spot[i * 3 + 1] + Math.sin(time * 0.42 + s * 1.7) * breath;
      const z = spot[i * 3 + 2] + Math.cos(time * 0.46 + s * 1.3) * breath;
      cells[base] = x;
      cells[base + 1] = y;
      cells[base + 2] = z;
      const deep = -probe.set(x, y, z).applyMatrix4(eye.matrixWorldInverse).z;
      const blocks = level.kind === "all" ? 0 : dim[i] * (1 - THREE.MathUtils.smoothstep(deep, reach - clear * 0.6, reach + clear));
      const grown = scale[i] * (1 - Math.min(1, blocks * 1.3));
      cells[base + 3] = grown;
      const color = base + COLUMNS * 4;
      cells[color] = tint[i].r;
      cells[color + 1] = tint[i].g;
      cells[color + 2] = tint[i].b;
      cells[color + 3] = dim[i];
      const mood = color + COLUMNS * 4;
      cells[mood] = heat[i];
      cells[mood + 1] = seed[i];
      cells[mood + 2] = nodes[i].status === "suspect" ? 2 : nodes[i].status === "expired" ? 1 : 0;
      cells[mood + 3] = aim[i];
      cells[mood + COLUMNS * 4] = aura[i];
      project(x, y, z, grown, screen, i);
    }
    space.clusters.forEach((c, i) => {
      project(c.x, c.y, c.z, c.r, hubs, i);
      crest[i] = hubs[i * 4 + 1];
      for (const m of communities[i].members) if (scale[m] > 0.2) crest[i] = Math.min(crest[i], screen[m * 4 + 1] - screen[m * 4 + 2] * 1.2);
    });
    state.needsUpdate = true;
    const s = fibers.getAttribute("stress") as THREE.BufferAttribute;
    s.array.set(stress);
    s.needsUpdate = true;
    const v = clouds.getAttribute("veil") as THREE.BufferAttribute;
    v.array.set(veil);
    v.needsUpdate = true;
  }

  function render(dt: number) {
    clockSeconds += reduced ? 0 : dt;
    shared.time.value = clockSeconds;
    advance(dt);
    shared.moment.value = clock ?? data.days.length;
    moveCamera(dt);
    upload(clockSeconds);
    sky.uniforms.unproject.value.copy(eye.matrixWorld).multiply(eye.projectionMatrixInverse);
    composer.render(dt);
  }

  function draw(now: number) {
    handle = 0;
    const real = last ? (now - last) / 1000 : 0.016; // sem quadro anterior (aba que voltou) não há atraso a medir
    last = now;
    render(Math.min(0.25, real));
    placeTags(now);
    tune(real);
    if (!reduced || flight || playing || tagsLeaving()) wake();
  }
  const tagsLeaving = () => [...tags.values()].some((t) => t.leaving);

  /**
   * Aparelho que não acompanha: sai o transbordo de luz e caem os pontos por pixel. Quanto maior o atraso, mais cedo;
   * sem placa de vídeo, bastam poucos quadros.
   */
  function tune(real: number) {
    slow = real > 0.024 ? slow + Math.min(20, (real / 0.024) ** 1.5) : Math.max(0, slow - 0.6);
    if (slow < 60) return;
    slow = 0;
    if (density > 1.5) density = Math.max(1.25, density - 0.35);
    else if (blooming) blooming = bloom.enabled = false;
    else if (composer.renderTarget1.samples) {
      for (const target of [composer.renderTarget1, composer.renderTarget2]) {
        target.samples = 0;
        target.dispose();
      }
    } else if (density > 0.6) density = Math.max(0.6, density - 0.25);
    else return;
    renderer.setPixelRatio(density);
    resize();
  }

  function resize() {
    width = capture?.width ?? host.clientWidth;
    height = capture?.height ?? host.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height);
    composer.setPixelRatio(density);
    composer.setSize(width, height);
    camera.aspect = eye.aspect = width / height;
    camera.updateProjectionMatrix();
    shared.focal.value = height / (2 * HALF);
    shared.ratio.value = density;
    shared.screen.value.set(width, height);
    wake();
  }

  // ---------------------------------------------------------------- gestos

  /** O que está sob o ponto: um objeto, o nome de uma comunidade ou a própria comunidade. */
  function pick(e: PointerEvent): { node: number; community: number } {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best = e.pointerType === "mouse" ? 7 : 20;
    let node = -1;
    for (let i = 0; i < count; i++) {
      if (screen[i * 4 + 3] <= 0 || scaleGoal[i] === 0 || dimGoal[i] > (level.kind === "node" ? 0.5 : 0.95)) continue;
      const gap = Math.hypot(screen[i * 4] - x, screen[i * 4 + 1] - y) - screen[i * 4 + 2];
      // entre dois sob o dedo, vale o da frente
      const score = gap < 0 ? screen[i * 4 + 3] / 1e5 - 1 : gap;
      if (score < best) {
        best = score;
        node = i;
      }
    }
    for (const t of tags.values()) if (!t.leaving && Math.abs(x - t.x) < t.w / 2 + 6 && y > t.y - 6 && y < t.y + t.h + 6 && node < 0) return { node: t.node, community: t.community };
    let community = -1;
    if (node < 0 && level.kind !== "node") {
      let near = Infinity;
      communities.forEach((_, i) => {
        const d = Math.hypot(hubs[i * 4] - x, hubs[i * 4 + 1] - y);
        if (d < hubs[i * 4 + 2] * 0.92 && d < near && !(level.kind === "community" && level.at === i)) {
          near = d;
          community = i;
        }
      });
    }
    return { node, community };
  }
  const events = new AbortController();
  const listen = { signal: events.signal };
  const down = { x: 0, y: 0, ok: false, at: 0 };
  function hoverAt(i: number) {
    if (hover === i) return;
    hover = i;
    nextTags = 0;
    direct();
  }
  canvas.addEventListener("pointerdown", (e) => Object.assign(down, { x: e.clientX, y: e.clientY, ok: e.isPrimary && e.button === 0, at: performance.now() }), listen);
  canvas.addEventListener(
    "pointerup",
    (e) => {
      if (!down.ok || Math.hypot(down.x - e.clientX, down.y - e.clientY) > 7 || performance.now() - down.at > 600 || folded) return;
      const { node, community } = pick(e);
      hoverAt(-1);
      if (node >= 0) on.node(node);
      else if (community >= 0) on.community(community);
      else on.empty();
    },
    listen,
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "mouse") return;
      leanGoal.set((e.clientX / width) * 2 - 1, (e.clientY / height) * 2 - 1);
      if (e.buttons || folded || flight || playing) return;
      const { node, community } = pick(e);
      canvas.style.cursor = node >= 0 || community >= 0 ? "pointer" : "";
      hoverAt(node);
    },
    listen,
  );
  canvas.addEventListener("pointerleave", () => (hoverAt(-1), leanGoal.set(0, 0)), listen);
  canvas.addEventListener("webglcontextlost", (e) => (e.preventDefault(), on.lost()), listen);
  document.addEventListener("visibilitychange", () => ((last = 0), wake()), listen);
  controls.addEventListener("start", () => {
    flight = null;
    still = -3;
    on.grab();
    wake();
  });
  controls.addEventListener("change", () => reduced && wake());

  // ---------------------------------------------------------------- abertura

  const observer = capture ? undefined : new ResizeObserver(resize);
  observer?.observe(host);
  resize();
  direct();
  settle();
  controls.maxDistance = space.extent * 9;
  {
    const half = size.clone().multiplyScalar(shrink / 2);
    const { x, y } = tangents();
    camera.position.set(0, 0, folded ? Math.max(half.x / x, half.y / y) * 1.12 : space.extent * 3);
    if (!folded) frame(0);
  }

  return {
    recolor,
    growthSeconds,
    /** A exportação usa o tempo do vídeo para desenhar a cena e seus nomes em um único quadro. */
    captureFrame(dt: number, output: CanvasRenderingContext2D) {
      if (disposed || gl.isContextLost()) throw new Error("WebGL context unavailable");
      render(dt);
      output.drawImage(canvas, 0, 0, width, height);
      const now = clockSeconds * 1000;
      placeTags(now);
      output.save();
      output.textAlign = "center";
      output.textBaseline = "top";
      output.fillStyle = shared.ink.value.getStyle();
      output.strokeStyle = shared.back.value.getStyle();
      output.lineWidth = 3;
      output.lineJoin = "round";
      for (const tag of tags.values()) {
        const community = tag.community >= 0;
        const title = community ? communities[tag.community].title : nodes[tag.node].title;
        output.globalAlpha = tag.leaving ? Math.max(0, (tag.leaving - now) / 260) : 1;
        output.font = `${community ? "650 15px" : "550 12px"} ${family}`;
        twoLines(output, title, tag.w).forEach((line, row) => {
          const y = tag.y + row * (community ? 19 : 15);
          output.strokeText(line, tag.x, y);
          output.fillText(line, tag.x, y);
        });
      }
      output.restore();
    },
    /** desdobra o mapa: os do centro saem primeiro */
    unfold() {
      if (!folded) return;
      folded = false;
      stiff = 2.5;
      nextTags = performance.now() + (few ? 350 : 1700); // com muitas peças, os nomes esperam as comunidades se formarem
      for (let i = 0; i < count; i++) wait[i] = 0.55 + (Math.hypot(spot[i * 3], spot[i * 3 + 1]) / space.extent) * 0.5 + seed[i] * 0.18;
      direct();
      frame(3);
      setTimeout(() => (stiff = 5.2), 3200);
    },
    /** dobra tudo de volta ao plano do mapa */
    fold(): Promise<void> {
      if (reduced || folded) return Promise.resolve();
      folded = true;
      hover = -1;
      marked = null;
      level = { kind: "all" };
      stiff = 8;
      wait.fill(0);
      direct();
      frame(0.75);
      return new Promise((done) => setTimeout(done, 720));
    },
    show(next: Level) {
      level = next;
      hover = -1;
      seat = 0;
      stiff = 5.2;
      if (folded) return;
      frame(next.kind === "all" ? 1.9 : 1.55);
      direct();
      nextTags = 0;
    },
    /** celular: põe o vizinho `i` da lista à frente da roda */
    turn(i: number) {
      if (seat === i) return;
      seat = i;
      direct();
    },
    neighbors: around,
    /** realça um conjunto (busca, tipo) e apaga o resto */
    mark(set: Set<number> | null) {
      marked = set;
      direct();
    },
    hover: hoverAt,
    margins(next: Insets) {
      insets = next;
      shiftGoal.set(next.right / 2, (next.bottom - next.top) / 2);
      if (reduced) shift.copy(shiftGoal);
      wake();
    },
    frame,
    zoom(factor: number) {
      polar.setFromVector3(camera.position.clone().sub(controls.target));
      fly(controls.target, Math.max(8, polar.radius * factor), heading(polar.theta, polar.phi), 0.45);
    },
    /** mostra o espaço como estava no instante `t` (null: hoje) */
    at(t: number | null) {
      playing = false;
      clock = t;
      direct();
    },
    play(from: number) {
      clock = from;
      playing = true;
      stiff = 5.2;
      direct();
    },
    pause() {
      playing = false;
      nextTags = 0;
      wake();
    },
    /** o mais próximo na direção pedida, entre os vizinhos (em foco) ou as comunidades */
    toward(dx: number, dy: number): Level | null {
      const from = level.kind === "node" ? [screen[level.at * 4], screen[level.at * 4 + 1]] : level.kind === "community" ? [hubs[level.at * 4], hubs[level.at * 4 + 1]] : [width / 2, height / 2];
      const options: [Level, number, number][] =
        level.kind === "node"
          ? around(level.at).map((i) => [{ kind: "node", at: i }, screen[i * 4], screen[i * 4 + 1]])
          : communities.map((_, i) => [{ kind: "community", at: i }, hubs[i * 4], hubs[i * 4 + 1]]);
      let best: Level | null = null;
      let least = Infinity;
      for (const [option, x, y] of options) {
        const ox = x - from[0];
        const oy = y - from[1];
        const along = ox * dx + oy * dy;
        const cost = Math.hypot(ox, oy) + 2 * Math.abs(ox * dy - oy * dx);
        if (along > 4 && cost < least) {
          least = cost;
          best = option;
        }
      }
      return best;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(handle);
      observer?.disconnect();
      events.abort();
      for (const t of trash) t.dispose();
      if (capture) renderer.forceContextLoss();
      host.replaceChildren();
    },
  };
}
