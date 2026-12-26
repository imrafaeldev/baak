// O que a placa de vídeo sabe desenhar no mapa: as silhuetas dos tipos, o corpo do nó (fundo, borda e ícone), o halo e
// os contornos de estado, a caixa dos grupos, os selos, as linhas e as pontas das setas. Tudo por distância até a borda,
// calculada em cada pixel: continua nítido em qualquer zoom.
import { type EdgeExtremity, type EdgeLayer, type EdgePath, type FragmentLayer, type SDFShape } from "sigma/rendering";
import { ICON_TYPES, iconSheet, OUTLINE, type Point, SHEET } from "../silhouettes";

const FLOAT = 5126;
const BYTE = 5121;
const num = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${+v.toFixed(5)}`);

// ------------------------------------------------------------------ silhuetas

/** Contorno recuado em `r`: arredondar de novo por fora devolve o tamanho original com os cantos suaves. */
function inset(points: Point[], r: number): Point[] {
  const n = points.length;
  const area = points.reduce((s, [x, y], i) => s + x * points[(i + 1) % n][1] - points[(i + 1) % n][0] * y, 0);
  const side = area > 0 ? 1 : -1;
  // cada lado anda `r` para dentro; o vértice novo é o cruzamento de dois lados
  const line = (i: number) => {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % n];
    const l = Math.hypot(bx - ax, by - ay);
    const nx = (-(by - ay) / l) * side;
    const ny = ((bx - ax) / l) * side;
    return { nx, ny, c: nx * ax + ny * ay + r };
  };
  return points.map((_, i) => {
    const a = line((i + n - 1) % n);
    const b = line(i);
    const det = a.nx * b.ny - a.ny * b.nx;
    return [(a.c * b.ny - b.c * a.ny) / det, (a.nx * b.c - b.nx * a.c) / det];
  });
}

/** Estica o contorno até encher a caixa de -1 a 1: o nó ocupa a mesma largura e altura em qualquer tipo. */
function fitted(points: Point[]): Point[] {
  const span = (axis: 0 | 1) => {
    const v = points.map((p) => p[axis]);
    const low = Math.min(...v);
    const high = Math.max(...v);
    return { middle: (low + high) / 2, half: (high - low) / 2 };
  };
  const [w, h] = [span(0), span(1)];
  return points.map(([x, y]) => [(x - w.middle) / w.half, (y - h.middle) / h.half]);
}

const glslName = (shape: string) => shape.replace(/[^a-z]/g, "");

function polygonShape(shape: string): SDFShape {
  const [raw, round] = OUTLINE[shape];
  const points = inset(fitted(raw), round);
  const name = glslName(shape);
  const n = points.length;
  const reach = Math.min(...points.map(([ax, ay], i) => {
    const [bx, by] = points[(i + 1) % n];
    return Math.abs(ax * by - bx * ay) / Math.hypot(bx - ax, by - ay);
  }));
  return {
    name,
    uniforms: [],
    inradiusFactor: reach + round,
    glsl: `
const vec2 P_${name}[${n}] = vec2[${n}](${points.map(([x, y]) => `vec2(${num(x)}, ${num(y)})`).join(", ")});
float sdf_${name}(vec2 p, float s) {
  p /= s;
  float d = 1e9;
  float side = 1.0;
  for (int i = 0, j = ${n - 1}; i < ${n}; j = i++) {
    vec2 e = P_${name}[j] - P_${name}[i];
    vec2 w = p - P_${name}[i];
    vec2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= P_${name}[i].y, p.y < P_${name}[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) side = -side;
  }
  return (side * sqrt(d) - ${num(round)}) * s;
}`,
  };
}

/** Largura e altura do grupo recolhido. */
export const COLLAPSED = { width: 64, height: 34 };
const CIRCLE: SDFShape = { name: "disc", uniforms: [], inradiusFactor: 1, glsl: "float sdf_disc(vec2 p, float s) { return length(p) - s; }" };
/** Quadro inteiro: quem decide o que aparece é a camada (halo, caixa de grupo, selos). */
const SHEET_SHAPE: SDFShape = { name: "sheet", uniforms: [], inradiusFactor: 1, glsl: "float sdf_sheet(vec2 p, float s) { return max(abs(p.x), abs(p.y)) - s; }" };
const PILL: SDFShape = {
  name: "pill",
  uniforms: [],
  inradiusFactor: COLLAPSED.height / COLLAPSED.width,
  glsl: `float sdf_pill(vec2 p, float s) { vec2 q = abs(p) - s * vec2(1.0, ${num(COLLAPSED.height / COLLAPSED.width)}) + s * 0.24; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - s * 0.24; }`,
};
const SHAPES: SDFShape[] = [CIRCLE, ...Object.keys(OUTLINE).map(polygonShape), PILL, SHEET_SHAPE];
const INDEX = new Map(SHAPES.map((s, i) => [s.name, i]));

export const SHEET_NAME = "sheet";
/** Nome da silhueta para a GPU; forma desconhecida vira círculo. */
export const shapeName = (shape: string | undefined, collapsed = false) => (collapsed ? "pill" : shape && OUTLINE[shape] ? glslName(shape) : "disc");
export const shapeIndex = (name: string) => INDEX.get(name) ?? 0;

// ------------------------------------------------------------------ nó

/** O que um elemento da GPU representa. */
export const KIND = { body: 0, aura: 1, box: 2, text: 3, badges: 4 } as const;
export const STROKE = { solid: 0, dashed: 1, dotted: 2, double: 3 } as const;
/** abaixo deste diâmetro na tela (px), o ícone e os selos somem aos poucos */
const ICON_FADE = [12, 17];
const CELL = 64;
const MARGIN = 5;

const nodeLayer: FragmentLayer = {
  name: "element",
  // a folha de ícones é declarada no próprio trecho: o Sigma compila este código também para gravar quem está em cada
  // ponto, sem passar por "beforeRender", e lá a textura ficaria presa à do próprio destino da gravação
  uniforms: [],
  attributes: [
    { name: "paper", size: 4, type: BYTE, normalized: true, source: "paper" },
    { name: "line", size: 4, type: BYTE, normalized: true, source: "line" },
    { name: "ink", size: 4, type: BYTE, normalized: true, source: "ink" },
    { name: "mark", size: 4, type: BYTE, normalized: true, source: "mark" },
    ...["kind", "span", "reach", "outline", "stroke", "dashes", "gap", "glow", "wide", "high", "glyph"].map((name) => ({ name, size: 1 as const, type: FLOAT, source: name })),
  ],
  glsl: `
float silhouette(int shape, vec2 p) {
  switch (shape) {
${SHAPES.map((s, i) => `    case ${i}: return sdf_${s.name}(p, 1.0);`).join("\n")}
  }
  return length(p) - 1.0;
}
// tinta sobre tinta, com a cor já multiplicada pela opacidade
vec4 stack(vec4 under, vec4 over) { return over + under * (1.0 - over.a); }
vec4 paint(vec4 color, float cover) { return vec4(color.rgb, 1.0) * color.a * clamp(cover, 0.0, 1.0); }
// parte coberta por traços ao longo de uma volta de comprimento total "around"; de longe, vira o tom médio
float dashed(vec2 uv, float around, float style, float px) {
  if (style < 0.5 || style > 2.5) return 1.0;
  float period = style < 1.5 ? 8.0 : 4.4;
  float share = style < 1.5 ? 0.62 : 0.5;
  float n = max(4.0, floor(around / period + 0.5));
  float soft = px * n / around;
  float x = abs(fract((atan(uv.y, uv.x) / 6.2831853 + 0.5) * n) - 0.5) * 2.0;
  return mix(1.0 - smoothstep(share - soft, share + soft, x), share, smoothstep(0.35, 0.7, soft));
}
#ifndef PICKING_MODE
uniform sampler2D u_icons;
#endif
float rounded(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
vec4 layer_element(vec4 paper, vec4 line, vec4 ink, vec4 mark, float kind, float span, float reach, float outline, float stroke, float dashes, float gap, float glow, float wide, float high, float glyph) {
  // p em unidades do plano do grafo; px é o tamanho de um pixel nelas
  vec2 p = context.uv * span;
  float px = context.aaWidth * span;
  vec4 c = vec4(0.0);
  if (kind < 0.5) {
    float d = context.sdf * span;
    c = paint(paper, 1.0);
    float rim = smoothstep(-px, px, d + stroke) * dashed(context.uv, 6.2831853 * span, dashes, px);
    c = stack(c, paint(line, rim * clamp(stroke / px, 0.0, 1.0)));
#ifndef PICKING_MODE
    if (glyph >= 0.0 && ink.a > 0.0) {
      vec2 q = p / (reach * 0.5);
      if (max(abs(q.x), abs(q.y)) < 1.1) {
        vec2 cell = vec2(mod(glyph, ${SHEET}.0), floor(glyph / ${SHEET}.0));
        vec2 at = (cell + 0.5 + vec2(q.x, -q.y) * ${num(0.5 - MARGIN / CELL)}) / ${SHEET}.0;
        float a = texture(u_icons, at, -0.6).a * smoothstep(${num(ICON_FADE[0])}, ${num(ICON_FADE[1])}, reach * 2.0 / px);
        c = stack(c, paint(ink, a));
      }
    }
#endif
  } else if (kind < 1.5) {
    // halo: cheio junto do nó, some na ponta
    float far = length(p) - reach;
    if (paper.a > 0.0) c = paint(paper, 1.0 - smoothstep(glow * 0.6, max(glow * 1.2, glow * 0.6 + 2.0 * px), far));
    if (line.a > 0.0) {
      float d = silhouette(int(outline + 0.5), p / reach) * reach - gap;
      float half_ = stroke * 0.5;
      float off = abs(d - half_) - max(half_, px * 0.5);
      float a = smoothstep(px * 0.6, -px * 0.6, off) * clamp(stroke / px, 0.0, 1.0);
      // duplo: dois traços com um respiro no meio
      if (dashes > 2.5) a *= mix(1.0, smoothstep(stroke * 0.12, stroke * 0.12 + px, abs(d - half_)), clamp(stroke / px - 1.5, 0.0, 1.0));
      a *= dashed(p, 6.2831853 * (reach + gap), dashes, px);
      c = stack(c, paint(line, a));
    }
  } else if (kind < 2.5) {
    float d = rounded(p, vec2(wide, high), min(12.0, min(wide, high)));
    c = paint(paper, smoothstep(px, -px, d));
    c = stack(c, paint(line, smoothstep(px, 0.0, abs(d + stroke * 0.5) - stroke * 0.5) * clamp(stroke / px, 0.35, 1.0)));
  } else if (kind > 3.5) {
    // selos nos cantos do nó, na mesma grade de 48 do ícone
    vec2 q = vec2(p.x, -p.y) / (reach * 2.0) * 48.0 + 24.0;
    float e = px / (reach * 2.0) * 48.0;
    float seen = smoothstep(${num(ICON_FADE[0])}, ${num(ICON_FADE[1])}, reach * 2.0 / px);
    float review = length(q - vec2(39.0, 9.0)) - 6.0;
    float canvas = rounded(q - vec2(8.0), vec2(5.0), 2.0);
    vec2 r = abs(q - vec2(39.0, 39.0));
    float risk = (r.x + r.y - 6.0) * 0.7071;
    if (paper.a > 0.0) c = stack(stack(c, paint(ink, smoothstep(e, -e, review - 1.0))), paint(paper, smoothstep(e, -e, review + 1.0)));
    if (line.a > 0.0) c = stack(stack(c, paint(ink, smoothstep(e, -e, canvas - 1.0))), paint(line, smoothstep(e, -e, canvas + 1.0)));
    if (mark.a > 0.0) c = stack(stack(c, paint(ink, smoothstep(e, -e, risk - 1.0))), paint(mark, smoothstep(e, -e, risk + 1.0)));
    c *= seen;
  }
  return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}`,
  lifecycle: ({ gl, getUniformLocation, requestRefresh }) => {
    // as unidades 0 a 7 são do Sigma
    const UNIT = 8;
    let texture: WebGLTexture | null = null;
    let sheet: HTMLCanvasElement | null = null;
    let stale = true;
    let asked = 0;
    return {
      init: () => {
        texture = gl.createTexture();
        // os ícones chegam quase juntos, um a um: o mapa é redesenhado uma vez por quadro, não uma por ícone
        sheet = iconSheet(ICON_TYPES, CELL, MARGIN, () => {
          stale = true;
          asked ||= requestAnimationFrame(() => {
            asked = 0;
            if (texture) requestRefresh();
          });
        });
      },
      beforeRender: () => {
        if (!texture || !sheet) return;
        gl.activeTexture(gl.TEXTURE0 + UNIT);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        if (stale) {
          stale = false;
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.uniform1i(getUniformLocation("u_icons"), UNIT);
      },
      kill: () => {
        if (texture) gl.deleteTexture(texture);
        texture = sheet = null;
      },
    };
  },
};
/** Célula do ícone de cada tipo na folha; tipo desconhecido usa o de conceito. */
export const glyphOf = (type: string | undefined) => {
  const i = ICON_TYPES.indexOf(type ?? "");
  return i < 0 ? ICON_TYPES.indexOf("concept") : i;
};

// ------------------------------------------------------------------ linhas e pontas

/** O Sigma desenha a linha com metade da espessura pedida: nos trechos abaixo, um pixel são duas unidades dele. */
const HALVED = 2;
/** A faixa da linha é um pouco maior que ela, para caber a seta; o traço é desenhado por dentro. */
const HEAD = 4;
export const strip = (width: number, arrow = 0) => HALVED * Math.max(width, arrow / HEAD);

/**
 * O traçado de toda aresta: um arco de um ponto de controle só, no meio, à distância `curvature` (em comprimentos da
 * aresta) da reta. Curvatura zero é a reta. Nesse arco `t` é a projeção na reta, então nada precisa ser procurado por
 * tentativas, como nos traçados que vêm com o Sigma: sem placa de vídeo, só preparar aqueles levava segundos.
 */
const ARC: EdgePath = {
  name: "arc",
  segments: 20,
  linearParameterization: true,
  uniforms: [],
  attributes: [{ name: "curvature", size: 1, type: FLOAT }],
  variables: { curvature: { type: "number", default: 0 } },
  glsl: `
vec2 path_arc_control(vec2 a, vec2 b) { return 0.5 * (a + b) + vec2(a.y - b.y, b.x - a.x) * v_curvature; }
vec2 path_arc_position(float t, vec2 a, vec2 b) {
  return mix(a, b, t) + vec2(a.y - b.y, b.x - a.x) * (2.0 * t * (1.0 - t) * v_curvature);
}
float path_arc_length(vec2 a, vec2 b) {
  vec2 c = path_arc_control(a, b);
  return (2.0 * distance(a, b) + distance(a, c) + distance(c, b)) / 3.0;
}
float path_arc_closest_t(vec2 p, vec2 a, vec2 b) {
  vec2 d = b - a;
  return clamp(dot(p - a, d) / max(dot(d, d), 1e-12), 0.0, 1.0);
}
float path_arc_t_at_distance(float far, vec2 a, vec2 b) { return clamp(far / max(path_arc_length(a, b), 1e-9), 0.0, 1.0); }
`,
  analyticalTangentGlsl: `
vec2 path_arc_tangent(float t, vec2 a, vec2 b) {
  vec2 d = b - a;
  return normalize(d + vec2(-d.y, d.x) * (2.0 * (1.0 - 2.0 * t) * v_curvature) + vec2(1e-9, 0.0));
}
vec2 path_arc_normal(float t, vec2 a, vec2 b) {
  vec2 along = path_arc_tangent(t, a, b);
  return vec2(-along.y, along.x);
}
`,
};

const edgeLayer: EdgeLayer = {
  name: "stroke",
  uniforms: [],
  attributes: ["width", "tip", "dash", "rest"].map((name) => ({ name, size: 1 as const, type: FLOAT, source: name })),
  glsl: `
vec4 layer_stroke(EdgeContext ctx) {
  float unit = ${num(HALVED)} * u_correctionRatio / u_sizeRatio;
  float px = ${num(HALVED)} * ctx.aaWidth;
  float wanted = v_width * unit;
  // linha mais fina que um pixel fica mais clara, não mais grossa
  float cover = clamp(wanted / px, 0.0, 1.0);
  if (v_zone > 1.5) {
    float tip = v_tip * unit;
    float inTip = step(ctx.distanceToTarget, tip);
    return vec4(v_color.rgb, v_color.a * mix(cover, max(cover, clamp(tip * 0.5 / px, 0.0, 1.0)), inTip));
  }
  if (wanted > px && wanted < ctx.thickness * 0.98) cover = smoothstep(px * 0.5, -px * 0.5, ctx.sdf + (ctx.thickness - wanted) * 0.5);
  if (v_rest > 0.0 && v_zone > 0.5) {
    float period = (v_dash + v_rest) * unit;
    float share = v_dash / (v_dash + v_rest);
    float x = abs(mod(ctx.distanceFromSource, period) - v_dash * unit * 0.5);
    x = min(x, period - x);
    float a = smoothstep(px * 0.5, -px * 0.5, x - v_dash * unit * 0.5);
    cover *= mix(a, share, smoothstep(0.3, 0.6, px / period));
  }
  return vec4(v_color.rgb, v_color.a * cover);
}`,
};

// medidas em espessuras da faixa: "s" é o comprimento da seta, "x" a distância até a ponta
const tip = (name: string, body: string, extra = 0): EdgeExtremity => ({
  name,
  length: HEAD * (1 + extra),
  widthFactor: HEAD,
  baseRatio: 0,
  uniforms: [],
  attributes: [],
  glsl: `
float extremity_${name}(vec2 uv, float lengthRatio, float widthRatio) {
  float unit = ${num(HALVED)} * u_correctionRatio / u_sizeRatio;
  float s = min(v_tip * unit / v_thickness, lengthRatio / ${num(1 + extra)});
  float h = 0.5 * clamp(max(v_width * unit, ${num(HALVED)} * v_thickness * v_antialiasingWidth) / v_thickness, 0.0, 1.0);
  float x = lengthRatio - uv.x;
  float y = abs(uv.y);
  float head = 0.0;
  float neck = s;
${body}
  return min(head, max(y - h, neck * 0.9 - x));
}`,
});
const SIDES = "max((y - x * 0.5) * 0.894, x - s)";
export const NO_TIP = "flush";
const EXTREMITIES: EdgeExtremity[] = [
  // rente ao nó, sem desenho próprio: só faz a linha parar na borda dele
  { name: NO_TIP, length: 0.02, widthFactor: 1, uniforms: [], attributes: [], glsl: `float extremity_${NO_TIP}(vec2 uv, float lengthRatio, float widthRatio) { return abs(uv.y) - 0.5; }` },
  tip("triangle", `  head = ${SIDES};`),
  tip("trianglebackcurve", `  head = max(${SIDES}, s * 0.56 - length(vec2(x - s * 1.3, y)));\n  neck = s * 0.8;`),
  tip("vee", `  head = max((y - x * 0.5) * 0.894, (x * 0.5 - s * 0.25 - y * 0.5) * 1.414);\n  neck = s * 0.5;`),
  tip("diamond", `  head = (abs(x - s * 0.5) + y - s * 0.5) * 0.7071;`),
  tip("triangletee", `  head = min(${SIDES}, max(y - s * 0.5, abs(x - s * 1.5) - s * 0.167));`, 0.7),
];
export const tipName = (arrow: string) => {
  const name = arrow.replace(/[^a-z]/g, "");
  return EXTREMITIES.some((e) => e.name === name) ? name : NO_TIP;
};

/** Ordem do desenho, de baixo para cima. */
export const DEPTH = { groups: "groups", glows: "glows", lines: "lines", lit: "lit", auras: "auras", nodes: "nodes", names: "names" } as const;
/** respiro entre a borda do nó e o nome dele */
export const LABEL_MARGIN = 1.5;

/** Menor espessura que o Sigma pode dar a uma linha: um pixel. Abaixo disso ela só clareia. */
export const HAIRLINE = HALVED;

export const PRIMITIVES = {
  depthLayers: Object.values(DEPTH),
  nodes: {
    shapes: SHAPES,
    layers: [nodeLayer],
    variables: {
      ...Object.fromEntries(["paper", "line", "ink", "mark"].map((name) => [name, { type: "color" as const, default: "#00000000" }])),
      ...Object.fromEntries(["kind", "span", "reach", "outline", "stroke", "dashes", "gap", "glow", "wide", "high", "glyph"].map((name) => [name, { type: "number" as const, default: 0 }])),
    },
    label: { margin: LABEL_MARGIN, zoomToLabelSizeRatioFunction: (ratio: number) => ratio },
  },
  edges: {
    paths: [ARC],
    extremities: EXTREMITIES,
    layers: [edgeLayer],
    variables: Object.fromEntries(["width", "tip", "dash", "rest"].map((name) => [name, { type: "number" as const, default: 0 }])),
    label: { fontSizeMode: "scaled" as const },
  },
};
