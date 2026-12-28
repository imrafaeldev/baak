// Materiais do espaço 3D. O estado de cada objeto (lugar, tamanho, cor, ênfase) mora numa textura que a cena reescreve a
// cada quadro; peças, halos e fibras leem dela pelo índice, então tudo se move junto com um envio só.
import * as THREE from "three";
import { ATLAS } from "./shapes";

/** objetos por linha da textura de estado; cada objeto ocupa ROWS linhas */
export const COLUMNS = 512;
export const ROWS = 4;

/** Uniformes comuns a todos os materiais: trocar o valor aqui vale para a cena inteira. */
export function sharedUniforms(state: THREE.Texture, noise: THREE.Texture, icons: THREE.Texture) {
  const color = () => ({ value: new THREE.Color() });
  return {
    state: { value: state },
    noise: { value: noise },
    icons: { value: icons },
    time: { value: 0 },
    /** 1 nos temas claros: tinta e sombra no lugar de luz */
    light: { value: 0 },
    /** pontos da tela por pixel: diz a partir de que tamanho o detalhe da peça se lê */
    ratio: { value: 1 },
    /** pixels por unidade a 1 de distância */
    focal: { value: 1 },
    screen: { value: new THREE.Vector2(1, 1) },
    /** distância em que a névoa começa e em que ela cobre tudo */
    fog: { value: new THREE.Vector2(100, 400) },
    /** quanto da estrutura já se formou: 0 no plano do mapa, 1 no espaço */
    risen: { value: 0 },
    moment: { value: 0 },
    back: color(),
    glow: color(),
    accent: color(),
    accent2: color(),
    surface: color(),
    ink: color(),
    edge: color(),
    expired: color(),
    suspect: color(),
  };
}
export type Shared = ReturnType<typeof sharedUniforms>;

const STATE = `
uniform highp sampler2D state;
uniform float time, light, focal, ratio;
uniform vec2 screen, fog;
uniform vec3 back, glow, accent, accent2, surface, ink, edge, expired, suspect;
vec4 cell(float index, int row) {
  int i = int(index + .5);
  return texelFetch(state, ivec2(i % ${COLUMNS}, (i / ${COLUMNS}) * ${ROWS} + row), 0);
}
// cores claras do tema não podem brilhar mais que as outras
float calm(vec3 c) { return 1. / (.72 + .75 * dot(c, vec3(.2126, .7152, .0722))); }
float haze(float distance) { return smoothstep(fog.x, fog.y, distance); }
`;
const OUTPUT = `
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;

/** Peça de vidro: corpo escuro (ou esmalte claro), borda acesa na cor do objeto e o ícone gravado na frente. */
export function tokenMaterial(shared: Shared, cellIndex: number) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, slot: { value: new THREE.Vector2(cellIndex % ATLAS, Math.floor(cellIndex / ATLAS)) } },
    vertexShader: `
      ${STATE}
      attribute float index;
      varying vec3 vNormal2, vView, vTint;
      varying vec2 vFace;
      varying float vFront, vDim, vGlow, vPixels, vHaze;
      void main() {
        vec4 place = cell(index, 0);
        vec4 tint = cell(index, 1);
        vec4 mood = cell(index, 2);
        // de frente para quem olha, balançando devagar: a luz corre pela borda
        float yaw = sin(time * .45 + mood.y * 40.) * .42 * (1. - mood.x * .6);
        float pitch = sin(time * .37 + mood.y * 71.) * .24 * (1. - mood.x * .6);
        mat3 turn = mat3(cos(yaw), 0., -sin(yaw), 0., 1., 0., sin(yaw), 0., cos(yaw))
                  * mat3(1., 0., 0., 0., cos(pitch), sin(pitch), 0., -sin(pitch), cos(pitch));
        vec4 center = viewMatrix * vec4(place.xyz, 1.);
        center.xyz += turn * position * place.w;
        vNormal2 = turn * normal;
        vView = center.xyz;
        vTint = tint.rgb;
        vDim = tint.a;
        vGlow = mood.x;
        vFace = position.xy;
        vFront = normal.z;
        vPixels = focal * place.w / max(.1, -center.z);
        vHaze = haze(-center.z);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      ${STATE}
      uniform sampler2D icons;
      uniform vec2 slot;
      varying vec3 vNormal2, vView, vTint;
      varying vec2 vFace;
      varying float vFront, vDim, vGlow, vPixels, vHaze;
      // estúdio: teto difuso, uma janela larga e uma faixa estreita do outro lado
      float studio(vec3 d) {
        float window = smoothstep(.62, .8, dot(d, normalize(vec3(-.55, .7, .5))));
        float strip = smoothstep(.93, .985, dot(d, normalize(vec3(.85, .1, .45))));
        return .18 * smoothstep(-.1, 1., d.y) + .95 * window + .7 * strip;
      }
      void main() {
        vec3 n = normalize(vNormal2);
        vec3 v = normalize(-vView);
        float facing = max(dot(n, v), 0.);
        vec3 r = (vec4(reflect(-v, n), 0.) * viewMatrix).xyz;
        float shine = studio(r);
        float key = max(dot(n, normalize(vec3(-.45, .75, .6))), 0.);
        float rim = pow(1. - facing, 2.5);
        float front = smoothstep(.93, .995, vFront);
        vec2 uv = vFace / .62 * .5 + .5;
        float inside = step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.);
        vec2 at = (vec2(uv.x, uv.y) + vec2(slot.x, ${ATLAS}. - 1. - slot.y)) / ${ATLAS}.;
        float icon = texture2D(icons, at).a * inside * front * smoothstep(8., 15., vPixels * ratio);

        // vidro escuro
        vec3 body = mix(surface, vTint, .16) * (.5 + .8 * key) + vTint * .1 * (1. - length(vFace));
        float level = calm(vTint);
        vec3 bevel = vTint * (.34 + .95 * key + rim * .9) * level;
        vec3 dark = mix(bevel, body, front) + mix(vec3(1.), vTint, .45) * shine * mix(.6, .08, front) * level;
        dark = mix(dark, vTint * 1.35 + .12, icon);
        // esmalte claro
        vec3 paper = mix(vec3(1.), vTint, .14) * (.86 + .16 * key);
        vec3 enamel = vTint * (.72 + .5 * key) + vec3(1.) * shine * .32;
        vec3 clear = mix(enamel, paper, front) + shine * .05 * front;
        clear = mix(clear, vTint * .92, icon);

        vec3 color = mix(dark, clear, light);
        // de longe a peça é um ponto: cor viva no lugar do detalhe
        float far = 1. - smoothstep(4., 13., vPixels * ratio);
        color = mix(color, vTint * mix((.8 + .5 * key) * calm(vTint), .8 + .35 * key, light), far * .85);
        color *= 1. + vGlow * mix(.45, .06, light);
        color = mix(color, back, clamp(vDim * mix(.8, .84, light) + vHaze * .85, 0., .94));
        gl_FragColor = vec4(color, 1.);
        ${OUTPUT}
      }`,
  });
}

/** Atrás de cada peça: o brilho (ou a sombra, nos temas claros), o aviso de revisão e a mira do foco. */
export function haloMaterial(shared: Shared) {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      ${STATE}
      attribute float index;
      varying vec2 vAt;
      varying vec3 vTint;
      varying vec4 vMood;
      varying float vDim, vHaze, vPixels, vAura;
      void main() {
        vec4 place = cell(index, 0);
        vec4 tint = cell(index, 1);
        vAura = cell(index, 3).x;
        vMood = cell(index, 2);
        vAt = position.xy * 4.2;
        vTint = tint.rgb;
        vDim = tint.a;
        vec4 center = viewMatrix * vec4(place.xyz, 1.);
        vPixels = focal * place.w / max(.1, -center.z);
        vHaze = haze(-center.z);
        center.xy += vAt * place.w;
        center.z -= place.w * .5;
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      ${STATE}
      varying vec2 vAt;
      varying vec3 vTint;
      varying vec4 vMood;
      varying float vDim, vHaze, vPixels, vAura;
      void main() {
        float d = length(vAt);
        float show = (1. - vDim) * (1. - vHaze);
        float fade = smoothstep(4.2, 2.4, d);
        // luz
        float aura = (exp(-d * d * .5) * .34 + exp(-d * 1.5) * .3) * fade;
        vec3 lit = vTint * calm(vTint) * aura * (.42 * vAura + vMood.x * 1.1) * show;
        // sombra projetada para baixo
        float s = length((vAt - vec2(.12, -.55)) * vec2(1., 1.12));
        float shade = smoothstep(1.75, .55, s) * .26 * show;
        // revisão: anel fino na cor da situação, com uma onda lenta
        float alert = step(.5, vMood.z);
        vec3 warn = vMood.z > 1.5 ? suspect : expired;
        float px = max(1.6 / max(vPixels, 1.), .03);
        float ring = smoothstep(px, 0., abs(d - 1.42)) * .9;
        float wave = fract(time * .3 + vMood.y * 7.);
        ring += smoothstep(px * 2.2, 0., abs(d - 1.42 - wave * 1.7)) * (1. - wave) * .6 * smoothstep(14., 30., vPixels * ratio);
        // de longe o aviso é só um contorno; a onda aparece de perto
        float close = smoothstep(9., 26., vPixels * ratio);
        ring *= alert * show * mix(.4, 1., close);
        // foco: três arcos girando
        float turn = atan(vAt.y, vAt.x) + time * .5;
        float aim = smoothstep(px * 1.1, 0., abs(d - 1.72)) * smoothstep(.12, .2, abs(fract(turn * 3. / 6.28318) - .5)) * vMood.w;
        vec3 mark = mix(accent, vTint, .15);
        vec3 color = mix(lit, ink * shade * .5, light) + warn * ring + mark * aim;
        float alpha = light * max(shade, max(ring, aim)) + (1. - light) * max(ring, aim) * .6;
        gl_FragColor = vec4(color, alpha);
        ${OUTPUT}
      }`,
  });
}

export const FIBER_STEPS = 22;
/** Relações: fitas em arco, com largura em pixels, em que a luz corre no sentido da relação. */
export function fiberMaterial(shared: Shared) {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      ${STATE}
      attribute vec2 ends;
      attribute vec3 tone;
      attribute vec4 via;
      attribute vec3 trait; // proximidade, semente, força do arco
      attribute float stress; // -1 apagada, 0 normal, 1 em destaque
      attribute float birth;
      uniform float moment;
      varying vec3 vColor, vHead;
      varying float vAlong, vSide, vStress, vSeed, vShow, vWide;
      vec3 bend(vec3 a, vec3 c, vec3 b, float t) { return mix(mix(a, c, t), mix(c, b, t), t); }
      void main() {
        vec4 a = cell(ends.x, 0), b = cell(ends.y, 0);
        vec4 ta = cell(ends.x, 1), tb = cell(ends.y, 1);
        float t = position.x;
        float far = distance(a.xyz, b.xyz);
        vec3 middle = (a.xyz + b.xyz) * .5;
        vec3 out1 = normalize(middle + vec3(trait.y - .5, .6, fract(trait.y * 13.) - .5) * 14.);
        vec3 arc = middle + out1 * far * trait.z;
        // entre comunidades, as relações passam juntas pelo mesmo corredor; em foco, vão direto
        vec3 c = mix(arc, via.xyz, via.w * (1. - max(stress, 0.)) * .8);
        vec4 p = projectionMatrix * viewMatrix * vec4(bend(a.xyz, c, b.xyz, t), 1.);
        vec4 q = projectionMatrix * viewMatrix * vec4(bend(a.xyz, c, b.xyz, t + (t > .5 ? -.02 : .02)), 1.);
        vec2 dir = (q.xy / q.w - p.xy / p.w) * screen * (t > .5 ? -1. : 1.);
        vec2 normal2 = normalize(vec2(-dir.y, dir.x) + 1e-6);
        float lit = max(stress, 0.);
        float width = clamp(focal * (.07 + trait.x * .1) / p.w, .55, 2.6) + lit * (1.3 + trait.x * 1.6);
        vWide = width + 1.5;
        p.xy += normal2 * position.y * vWide / screen * 2. * p.w * .5;
        vAlong = t;
        vSide = position.y;
        vStress = stress;
        vSeed = trait.y;
        vColor = mix(mix(ta.rgb, tb.rgb, t), tone, lit * .55);
        vHead = mix(tone, vec3(1.), .45);
        float born = min(min(1., a.w), min(1., b.w));
        vShow = born * step(birth, moment) * (1. - haze(p.w) * (1. - lit * .7));
        gl_Position = p;
      }`,
    fragmentShader: `
      ${STATE}
      uniform float risen;
      varying vec3 vColor, vHead;
      varying float vAlong, vSide, vStress, vSeed, vShow, vWide;
      void main() {
        float body = 1. - smoothstep(1. - 1.6 / vWide, 1., abs(vSide));
        float lit = max(vStress, 0.), off = max(-vStress, 0.);
        float beat = time * (.16 + lit * .24) + vSeed * 9.;
        // em repouso, só uma relação em cada poucas se acende por vez
        float turn = step(.72, fract(sin(floor(beat) * 12.9 + vSeed * 78.2) * 43758.5));
        float behind = fract(beat) * 1.5 - .1 - vAlong;
        float comet = smoothstep(0., .02, behind) * exp(-behind * mix(16., 9., lit)) * max(lit, turn * .75) * (1. - off) * risen;
        float base = mix(mix(.2, .3, light), .8, lit) * (1. - off * .9);
        vec3 plain = mix(mix(edge, vColor, .62), vColor, lit);
        vec3 color = plain * mix(1., 1.15, lit * (1. - light));
        float a = body * vShow * base;
        vec3 spark = mix(vHead * 2.2, accent, light) * comet * body * vShow;
        gl_FragColor = vec4(color * a + spark * mix(1., .9, light), a * mix(.75, 1., light) + comet * body * vShow * light * .9);
        ${OUTPUT}
      }`,
  });
}

/** Matéria de cada comunidade: uma névoa na cor dela (aquarela, nos temas claros). */
export function nebulaMaterial(shared: Shared) {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      ${STATE}
      attribute vec4 cloud; // centro e raio
      attribute vec3 tone;
      attribute vec2 veil; // presença e semente
      varying vec2 vAt;
      varying vec3 vTone;
      varying float vShow, vSeed;
      void main() {
        vec4 center = viewMatrix * vec4(cloud.xyz, 1.);
        float distance = -center.z;
        vAt = position.xy * 2.;
        // de dentro, a névoa se abre para não cobrir os objetos
        vShow = veil.x * smoothstep(cloud.w * 1.2, cloud.w * 4.6, distance) * (1. - haze(distance) * .8);
        vSeed = veil.y;
        vTone = tone;
        center.xy += vAt * (cloud.w * 1.55 + 5.);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      ${STATE}
      uniform sampler2D noise;
      varying vec2 vAt;
      varying vec3 vTone;
      varying float vShow, vSeed;
      void main() {
        float d = length(vAt);
        if (d > 1. || vShow < .003) discard;
        float slow = time * .006;
        vec2 warp = texture2D(noise, vAt * .16 + vSeed * 3.1 + slow).rg - .5;
        float cloud = texture2D(noise, vAt * .3 + warp * .5 + vSeed * 7.7 - slow).r;
        float fine = texture2D(noise, vAt * .75 - warp * .8 + vSeed * 1.7).g;
        float body = smoothstep(1., .05, d + (cloud - .5) * .75);
        float density = body * smoothstep(.2, .85, cloud * .75 + fine * .35);
        vec3 color = mix(vTone, mix(accent2, vTone, .5), smoothstep(.45, .75, fine));
        float a = density * vShow;
        gl_FragColor = vec4(color * a * mix(.17 * calm(color), .24, light), a * mix(0., .24, light));
        ${OUTPUT}
      }`,
  });
}

/** Fundo na cor do tema, com um clarão ao centro e matéria distante; o granulado evita faixas no degradê. */
export function skyMaterial(shared: Shared) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, unproject: { value: new THREE.Matrix4() } },
    depthWrite: false,
    depthTest: false,
    vertexShader: `
      uniform mat4 unproject;
      varying vec2 vAt;
      varying vec3 vDir;
      void main() {
        vAt = position.xy;
        vec4 far = unproject * vec4(position.xy, 1., 1.);
        vDir = far.xyz / far.w - cameraPosition;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: `
      ${STATE}
      uniform sampler2D noise;
      varying vec2 vAt;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 w = abs(d);
        w /= w.x + w.y + w.z;
        float n = texture2D(noise, d.yz * .38).r * w.x + texture2D(noise, d.xz * .38).r * w.y + texture2D(noise, d.xy * .38).r * w.z;
        float m = texture2D(noise, d.yz * .2 + .3).g * w.x + texture2D(noise, d.xz * .2 + .3).g * w.y + texture2D(noise, d.xy * .2 + .3).g * w.z;
        float center = exp(-dot(vAt, vAt) * 1.1);
        vec3 color = mix(back, glow, center * mix(.75, .6, light));
        float wisps = smoothstep(.46, .78, n);
        vec3 hue = mix(accent, accent2, smoothstep(.35, .65, m));
        color = mix(color + hue * wisps * .035, mix(color, hue, wisps * .035), light);
        float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
        gl_FragColor = vec4(max(color + grain * .0035, 0.), 1.);
        ${OUTPUT}
      }`,
  });
}

/** Poeira: dá a medida do espaço quando a câmera anda. */
export function dustMaterial(shared: Shared) {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      ${STATE}
      attribute vec2 grain; // semente e tamanho
      varying float vShow;
      varying vec3 vColor;
      void main() {
        vec4 p = viewMatrix * vec4(position, 1.);
        float size = focal * grain.y / max(1., -p.z);
        gl_PointSize = clamp(size, 1.2, 7.);
        vShow = clamp(size, .15, 1.) * (.6 + .4 * sin(time * (.4 + grain.x) + grain.x * 90.)) * smoothstep(3., 26., -p.z);
        vColor = mix(ink, mix(accent, accent2, grain.x), .35 + .3 * grain.x);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      ${STATE}
      varying float vShow;
      varying vec3 vColor;
      void main() {
        float a = smoothstep(.5, .1, length(gl_PointCoord - .5)) * vShow * mix(.6, .2, light);
        gl_FragColor = vec4(vColor * a, a * light);
        ${OUTPUT}
      }`,
  });
}

/** Chão: círculos e raios como numa carta de navegação, a referência de cima e de baixo. */
export function floorMaterial(shared: Shared, reach: number) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, reach: { value: reach } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vAt;
      void main() {
        vAt = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      ${STATE}
      uniform float reach, risen;
      varying vec2 vAt;
      float line(float v, float w) { return 1. - smoothstep(0., 1.4, abs(fract(v - .5) - .5) / max(w, 1e-5)); }
      void main() {
        float d = length(vAt) / reach;
        float ring = d * 9.;
        float ray = atan(vAt.y, vAt.x) / 6.28318530718 * 36.;
        float rw = fwidth(ring);
        float aw = fwidth(vAt.x) + fwidth(vAt.y);
        aw = aw / max(length(vAt), .01) / 6.28318530718 * 36. * .7;
        float strong = 1. - step(.5, mod(floor(ray + .5), 3.));
        float a = line(ring, rw) * .8 + line(ray, aw) * smoothstep(.1, .28, d) * mix(.3, .65, strong);
        float ticks = line(ray * 5., aw * 5.) * (1. - smoothstep(.012, .016, abs(d - 8. / 9. - .012)));
        a = (min(a, 1.) + ticks * .8) * smoothstep(1., .3, d) * risen;
        a *= 1. - smoothstep(.35, .7, rw);
        gl_FragColor = vec4(mix(edge, accent, .22), a * mix(.26, .4, light));
        ${OUTPUT}
      }`,
  });
}
