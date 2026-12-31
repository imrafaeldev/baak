import * as T from "three";

// A single network surrounds the entire camera route. Each luminous point
// carries its own focal blur, so the effect needs no full-screen blur pass.
export function universe(scene, stops, palette, anchors, compact) {
  let seed = 81;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const noise = () => random() + random() + random() - 1.5;
  const v = [],
    colors = [],
    sizes = [],
    edges = [],
    phase = [];
  function point(position, color, size) {
    v.push(...position.toArray());
    colors.push(...color.toArray());
    sizes.push(size);
    phase.push(random() * 6.28);
    return sizes.length - 1;
  }
  function cluster(p, tone, r, n) {
    const center = point(p, tone, 9);
    const samples = [];
    for (let i = 0; i < n; i++) {
      const a = random() * 6.283;
      const distance = (0.12 + random() ** 1.6) * r;
      const pos = p
        .clone()
        .add(
          new T.Vector3(
            Math.cos(a) * distance,
            Math.sin(a) * distance * 0.76,
            noise() * r * 1.8,
          ),
        );
      pos.y += 0.3 * (pos.x - p.x);
      const id = point(pos, tone, 1 + random() ** 4 * 4);
      for (let j = Math.max(0, i - 22); j < i; j++) {
        if (samples[j].pos.distanceToSquared(pos) < r * r * 0.24)
          edges.push(id, samples[j].id);
      }
      if (i % 9 === 0) edges.push(center, id);
      samples.push({ pos, id });
    }
  }
  function stream(start, end, tint, bend, count) {
    const mid = start.clone().lerp(end, 0.5).add(bend);
    const curve = new T.QuadraticBezierCurve3(start, mid, end);
    const head = point(start, tint, 2);
    let last = head;
    for (let j = 1; j <= count; j++) {
      const p = curve.getPoint(j / count);
      const id = point(p, tint, j % 22 === 0 ? 4 : 1.1);
      edges.push(last, id);
      last = id;
      for (let n = 0; n < 2; n++) {
        const q = p
          .clone()
          .add(new T.Vector3(noise(), noise(), noise()).multiplyScalar(0.45));
        const k = point(q, tint, random() * 2.6);
        if (n === 0) edges.push(id, k);
      }
    }
  }
  stops.forEach((stop, k) => {
    const primary = palette[[2, 1, 0, 3, 4][k]];
    const root = stop.clone().add(new T.Vector3(0, 0, -10));
    if (!k) {
      anchors.forEach((p, i) => {
        cluster(p, palette[i], i === 2 ? 2 : 1.35, compact ? 85 : 175);
        stream(
          p,
          anchors[2],
          palette[i],
          new T.Vector3(noise(), noise() * 2, 1.5),
          52,
        );
      });
    }
    const around = [];
    for (let j = 0; j < 16; j++) {
      const a = (j * Math.PI) / 8 + 0.24 * k;
      const r = 3.4 + random() * 2.5;
      const p = root
        .clone()
        .add(
          new T.Vector3(
            Math.cos(a) * r * 1.25,
            Math.sin(a) * r,
            noise() * 5 - 1,
          ),
        );
      around.push(p);
      const tint = j % 4 === 0 ? palette[(j + k) % 5] : primary;
      cluster(p, tint, 1.4 + random(), compact ? 24 : 60);
      if (j > 0)
        stream(around[j - 1], p, tint, new T.Vector3(noise(), noise(), -2), 19);
      if (!k)
        stream(
          p,
          anchors[j % 5],
          palette[j % 5],
          new T.Vector3(noise(), noise(), noise() * 3),
          30,
        );
      if (k > 0 && j % 2 === 0) {
        const prev = stops[k - 1]
          .clone()
          .add(
            new T.Vector3(
              3.1 * Math.cos(a - 1.2),
              3.1 * Math.sin(a - 1.2),
              -10,
            ),
          );
        stream(
          prev,
          p,
          tint,
          new T.Vector3(-2 * Math.sin(a), Math.cos(a) * 2, 0),
          88,
        );
      }
    }
  });
  // Sparse peripheral webs give nearby objects strong parallax.
  for (let j = 0; j < 150; j++) {
    const p = new T.Vector3(noise() * 17, noise() * 11, 2 - random() * 114);
    cluster(p, palette[j % 5], 1.5 + random() * 2, compact ? 8 : 18);
  }
  const geometry = new T.BufferGeometry();
  function attr(key, array, n) {
    geometry.setAttribute(key, new T.Float32BufferAttribute(array, n));
  }
  attr("position", v, 3);
  attr("color", colors, 3);
  attr("size", sizes, 1);
  attr("phase", phase, 1);
  const wires = new T.BufferGeometry();
  wires.setIndex(edges);
  for (const key of ["position", "color", "size", "phase"])
    wires.setAttribute(key, geometry.getAttribute(key));
  const uniforms = {
    clock: { value: 0 },
    scale: { value: 1 },
    focus: { value: 10 },
    pointer: { value: new T.Vector2(-4, -4) },
    speed: { value: 0 },
  };
  const vertexShader = `
 attribute float size,phase;
 uniform float clock,scale,focus,speed;
 uniform vec2 pointer;
 varying vec3 tint;
 varying float alpha,blur;
 void main(){
 vec4 p=modelViewMatrix*vec4(position,1.);
 float z=max(.01,-p.z);
 vec4 clip=projectionMatrix*p;
 vec2 delta=clip.xy/z-pointer;
 float nearMouse=1.-smoothstep(.0,.34,length(delta));
 clip.xy+=delta*nearMouse*.36*z;
 gl_Position=clip;
 blur=clamp(abs(1.-focus/z)*.52,0.,1.);
 float trail=pow(max(0.,cos(position.z*.98+clock*2.3+position.x*.55)),12.);
 float pulse=.78+.22*sin(clock*1.5+phase);
 float intensity=pulse+trail*.92+nearMouse;
 tint=color*intensity;
 alpha=smoothstep(.38,2.8,z)*(1.-smoothstep(11.,28.,z));
 #ifdef WIRE
 alpha*=.22*(1.-blur);
 #else
 gl_PointSize=clamp(scale*(size*(3.7+nearMouse*2.)*10./z+blur*blur*34.+speed*3.),1.,96.);
 alpha*=1.-.90*blur;
 #endif
 }`;
  const transparent = {
    depthWrite: false,
    transparent: true,
    blending: T.AdditiveBlending,
    vertexColors: true,
    uniforms,
    vertexShader,
  };
  const stars = new T.Points(
    geometry,
    new T.ShaderMaterial({
      ...transparent,
      fragmentShader: `
 varying vec3 tint;varying float alpha,blur;
 void main(){
 float d=length(gl_PointCoord-.5)*2.;
 float glow=exp(-4.8*d)+.85*(1.-smoothstep(.04,.22,d));
 float bokeh=(1.-smoothstep(.76,1.,d))*.28;
 gl_FragColor=vec4(tint,alpha*mix(glow,bokeh,blur));
 }`,
    }),
  );
  const network = new T.LineSegments(
    wires,
    new T.ShaderMaterial({
      ...transparent,
      defines: { WIRE: 1 },
      fragmentShader: `
 varying vec3 tint;varying float alpha;
 void main(){gl_FragColor=vec4(tint,alpha);}`,
    }),
  );
  scene.add(stars, network);
  return uniforms;
}
