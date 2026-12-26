// Desenho sem WebGL. A câmera, o layout e o toque continuam a cargo do motor do mapa.
import { iconPaths, typeIcon } from "../../../components/Icon";
import { along, bend, type Elements, type MapEdge, type MapNode, type Pos } from "./elements";
import { arrowLength, EDGE_FONT, edgeLook, nodeLook, type EdgeLook, type NodeLook } from "./look";
import { OUTLINE } from "../silhouettes";
import type { RendererOptions } from "./renderer";

const outlines = new Map<string, Path2D>();
const icons = new Map<string, HTMLImageElement>();

function outline(shape: string) {
  let path = outlines.get(shape);
  if (path) return path;
  path = new Path2D();
  const points = OUTLINE[shape]?.[0];
  if (points) {
    points.forEach(([x, y], i) => i ? path!.lineTo(x, -y) : path!.moveTo(x, -y));
    path.closePath();
  } else path.arc(0, 0, 1, 0, 2 * Math.PI);
  outlines.set(shape, path);
  return path;
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, plate?: string) {
  if (plate) {
    const m = ctx.measureText(text);
    ctx.fillStyle = plate;
    ctx.fillRect(x - m.width / 2 - 2, y - m.actualBoundingBoxAscent - 2, m.width + 4, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + 4);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawEdge(ctx: CanvasRenderingContext2D, e: MapEdge, look: EdgeLook, opts: RendererOptions, zoom: number) {
  const offset = bend(e, opts.curve, opts.many);
  const a = e.source;
  const b = e.target;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!length) return;
  const t = Math.max(0.5, 1 - b.half.x / length);
  const tip = along(e, offset, t);
  const mid = along(e, offset, t / 2);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  if (offset) ctx.quadraticCurveTo(2 * mid.x - (a.x + tip.x) / 2, 2 * mid.y - (a.y + tip.y) / 2, tip.x, tip.y);
  else ctx.lineTo(tip.x, tip.y);

  if (look.glow) {
    ctx.globalAlpha = look.glow.opacity;
    ctx.strokeStyle = look.glow.color;
    ctx.lineWidth = look.width + 2 * look.glow.pad;
    ctx.stroke();
  }
  ctx.globalAlpha = look.opacity;
  ctx.strokeStyle = look.color;
  ctx.lineWidth = Math.max(0.65 / zoom, look.width);
  if (look.style !== "solid") ctx.setLineDash(look.dash);
  ctx.stroke();
  if (look.style !== "solid") ctx.setLineDash([]);

  if (look.arrow !== "none" && look.arrow && zoom * length > 12) {
    const back = along(e, offset, t - 0.01);
    const size = Math.min(length * 0.2, arrowLength(look.width, look.arrowScale));
    ctx.save();
    ctx.translate(tip.x, tip.y);
    ctx.rotate(Math.atan2(tip.y - back.y, tip.x - back.x));
    ctx.scale(size, size);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-1, -0.5);
    if (look.arrow === "vee" || look.arrow === "triangle-backcurve") ctx.lineTo(-0.65, 0);
    if (look.arrow === "diamond") ctx.lineTo(-2, 0);
    ctx.lineTo(-1, 0.5);
    ctx.closePath();
    if (look.arrow === "triangle-tee") ctx.rect(-1.6, -0.5, 0.22, 1);
    ctx.fillStyle = look.color;
    ctx.fill();
    ctx.restore();
  }
}

function drawNode(ctx: CanvasRenderingContext2D, n: MapNode, look: NodeLook, zoom: number, paper: string, redraw: () => void) {
  const { x, y } = n.half;
  const path = outline(n.data.shape ?? "");
  ctx.save();
  ctx.translate(n.x, n.y);
  ctx.scale(x, n.kind === "gc" ? x : y);
  const shape = n.kind === "gc" ? new Path2D() : path;
  if (n.kind === "gc") shape.roundRect(-1, -y / x, 2, 2 * y / x, 0.24);
  if (look.halo) {
    ctx.globalAlpha = look.halo.opacity;
    ctx.strokeStyle = look.halo.color;
    ctx.lineWidth = 2 * look.halo.pad / x;
    ctx.stroke(shape);
  }
  ctx.globalAlpha = look.opacity * look.fillOpacity;
  ctx.fillStyle = look.fill;
  ctx.fill(shape);
  if (look.borderWidth > 0) {
    ctx.globalAlpha = look.opacity * look.borderOpacity;
    ctx.strokeStyle = look.border;
    ctx.lineWidth = look.borderWidth / x;
    if (look.borderStyle !== "solid") ctx.setLineDash(look.borderStyle === "dotted" ? [0.05, 0.13] : [0.24, 0.16]);
    ctx.stroke(shape);
    ctx.setLineDash([]);
  }
  if (look.ring) {
    const ring = look.ring;
    ctx.globalAlpha = ring.opacity;
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = ring.width / x;
    const scale = 1 + ring.offset / x;
    ctx.save();
    ctx.scale(scale, scale);
    ctx.stroke(shape);
    ctx.restore();
  }
  if (look.icon && n.kind !== "gc" && x * zoom >= 5) {
    const name = typeIcon(n.data.type ?? "");
    const key = `${name}/${look.icon}`;
    let icon = icons.get(key);
    if (!icon) {
      icon = new Image();
      icon.onload = redraw;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="${look.icon}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${iconPaths(name)}</svg>`;
      icon.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      icons.set(key, icon);
    }
    ctx.globalAlpha = look.opacity;
    if (icon.naturalWidth) ctx.drawImage(icon, -0.66, -0.66, 1.32, 1.32);
    [n.data.badge, n.data.canvas, n.data.risk].forEach((badge, i) => {
      if (!badge) return;
      ctx.beginPath();
      ctx.arc(0.72, -0.64 + 0.55 * i, 0.22, 0, 2 * Math.PI);
      ctx.fillStyle = badge;
      ctx.fill();
      ctx.lineWidth = 0.07;
      ctx.strokeStyle = paper;
      ctx.stroke();
    });
  }
  ctx.restore();
}

export function drawCanvas(canvas: HTMLCanvasElement, els: Elements, opts: RendererOptions, zoom: number, pan: Pos, redraw: () => void) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height) return;
  const density = Math.min(1.5, window.devicePixelRatio || 1);
  const w = Math.round(width * density), h = Math.round(height * density);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d")!;
  ctx.resetTransform();
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(density * zoom, 0, 0, density * zoom, density * pan.x, density * pan.y);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const nodes = [];
  for (const n of els.nodes.values()) {
    const look = nodeLook(n, opts.palette, opts.mobile);
    if (look.hidden) continue;
    if (n.group) {
      const b = els.groupBox(n);
      if (!b) continue;
      ctx.globalAlpha = look.fillOpacity * look.opacity;
      ctx.fillStyle = look.fill;
      ctx.fillRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
      ctx.globalAlpha = look.borderOpacity * look.opacity;
      ctx.strokeStyle = look.border;
      ctx.lineWidth = look.borderWidth;
      if (look.borderWidth) ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
      ctx.globalAlpha = look.textOpacity * look.opacity;
      ctx.font = `600 ${look.textSize}px ${opts.font}`;
      label(ctx, look.text, (b.x1 + b.x2) / 2, b.y1 - 10 - look.textSize / 2, look.textColor);
    } else {
      const x = n.x * zoom + pan.x, y = n.y * zoom + pan.y;
      const margin = n.size * zoom + 110;
      if (x >= -margin && x <= width + margin && y >= -margin && y <= height + margin) nodes.push({ n, look });
    }
  }
  const edges = [...els.edges.values()].map((e) => ({ e, look: edgeLook(e, opts.palette) }));
  edges.sort((a, b) => a.look.z - b.look.z);
  for (const { e, look } of edges) if (!look.hidden) drawEdge(ctx, e, look, opts, zoom);
  ctx.font = `400 ${EDGE_FONT}px ${opts.font}`;
  for (const { e, look } of edges) {
    if (look.hidden || !look.label) continue;
    const p = along(e, bend(e, opts.curve, opts.many), 0.5);
    ctx.globalAlpha = look.opacity;
    label(ctx, look.label, p.x, p.y, opts.palette.text2, opts.palette.sup0);
  }
  for (const { n, look } of nodes) drawNode(ctx, n, look, zoom, opts.palette.sup0, redraw);
  for (const { n, look } of nodes) {
    if (!look.text) continue;
    const size = n.name?.size ?? look.textSize;
    const side = n.name?.side ?? "bottom";
    const offset = n.kind === "gc" ? 0 : n.half.y + size;
    ctx.font = `${look.bold ? 600 : 400} ${size}px ${opts.font}`;
    ctx.globalAlpha = look.opacity * look.textOpacity;
    const wide = side === "right" || side === "left" ? ctx.measureText(look.text).width / 2 + 2 : 0;
    const x = n.x + (side === "right" ? n.half.x + wide : side === "left" ? -n.half.x - wide : 0);
    const y = n.y + (side === "bottom" ? offset : side === "top" ? -offset : 0);
    label(ctx, look.text, x, y, look.textColor, look.plate ? opts.palette.sup0 : undefined);
  }
  ctx.globalAlpha = 1;
}
