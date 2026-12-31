import * as T from "three";
import { universe } from "./universe.js";

export function createScene(canvas, buttons, screens, enlarge, select) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(45, 1, 0.08, 38);
  const graph = canvas.parentElement;
  const compact = matchMedia("(max-width:800px)");
  const style = getComputedStyle(canvas);
  const palette = ["cyan", "tipo-decisao", "azul", "lente-2", "tipo-fluxo"].map(
    (name) => new T.Color(style.getPropertyValue("--" + name).trim()),
  );
  const stops = [
    [0, 0, 0],
    [3, 2, -22],
    [-3, -1.5, -44],
    [2, -2, -66],
    [0, 1, -88],
  ].map((v) => new T.Vector3(...v));
  const route = new T.CatmullRomCurve3(stops, false, "catmullrom", 0.46);
  const anchors = [
    [-2.75, 1.45, -10.8],
    [2.4, 2, -9.9],
    [0, 0, -9],
    [-2.35, -2.12, -9.7],
    [2.72, -2.04, -10.6],
  ].map((v) => new T.Vector3(...v));
  const uniforms = universe(scene, stops, palette, anchors, compact.matches);
  // Follow signal packets through the links between adjacent neighborhoods.
  const cables = [];
  for (let j = 0; j < 6; j++) {
    const waypoints = [];
    for (let i = 0; i <= 80; i++) {
      const u = i / 80,
        theta = u * 12 + (j * Math.PI) / 3;
      const radius = 1.85 + 0.5 * Math.cos(j + u * 23);
      const point = route.getPoint(u);
      point.x += Math.cos(theta) * radius;
      point.y += Math.sin(theta) * radius;
      point.z -= 2;
      waypoints.push(point);
    }
    const cable = new T.Mesh(
      new T.TubeGeometry(
        new T.CatmullRomCurve3(waypoints),
        280,
        0.018,
        5,
        false,
      ),
      new T.ShaderMaterial({
        depthWrite: false,
        transparent: true,
        blending: T.AdditiveBlending,
        uniforms: {
          clock: uniforms.clock,
          speed: uniforms.speed,
          tint: { value: palette[j % 5] },
          offset: { value: j * 0.24 },
        },
        vertexShader: `varying float depth,along;
 void main(){
 vec4 p=modelViewMatrix*vec4(position,1.);
 depth=-p.z;along=uv.x;
 gl_Position=projectionMatrix*p;
 }`,
        fragmentShader: `uniform vec3 tint; uniform float clock,offset,speed;varying float depth,along;
 void main(){
 float packet=pow(max(0.,cos(along*62.-clock*4.+offset)),15.);
 float fade=smoothstep(.4,2.,depth)*(1.-smoothstep(9.,22.,depth));
 gl_FragColor=vec4(tint,speed*fade*(.3+packet));
 }`,
      }),
    );
    scene.add(cable);
    cables.push(cable);
  }
  const panels = [],
    nodes = [],
    pickable = [];
  const stone = new T.IcosahedronGeometry(0.22, 1);
  const ring = new T.TorusGeometry(0.38, 0.009, 6, 70);
  const wire = new T.WireframeGeometry(new T.IcosahedronGeometry(0.32, 0));
  function hub(pos, id, chapter) {
    const g = new T.Group();
    const color = palette[id];
    const core = new T.Mesh(stone, new T.MeshBasicMaterial({ color }));
    const shell = new T.LineSegments(
      wire,
      new T.LineBasicMaterial({ color, transparent: true, opacity: 0.62 }),
    );
    const halo = new T.Mesh(
      ring,
      new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }),
    );
    g.add(core, shell, halo);
    g.position.copy(pos);
    scene.add(g);
    nodes.push({ g, id, chapter, core, shell, halo });
    core.userData = { id, chapter };
    pickable.push(core);
  }
  anchors.forEach((pos, id) => hub(pos, id, 0));
  screens.forEach((image, i) => {
    const id = [1, 0, 3, 4][i];
    const texture = new T.Texture(image);
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    const size = 7.35;
    const plane = new T.Mesh(
      new T.PlaneGeometry(size, (size * 9) / 16),
      new T.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0 }),
    );
    const outline = new T.LineSegments(
      new T.EdgesGeometry(plane.geometry),
      new T.LineBasicMaterial({ color: palette[id], transparent: true }),
    );
    plane.add(outline);
    plane.position.copy(stops[i + 1]).z -= 10;
    plane.position.x += 0.24;
    plane.userData = { panel: true, chapter: i + 1 };
    scene.add(plane);
    panels.push(plane);
    pickable.push(plane);
    hub(stops[i + 1].clone().add(new T.Vector3(0, 2.68, -10)), id, i + 1);
    image
      .decode()
      .then(() => {
        texture.needsUpdate = true;
        request();
      })
      .catch(() => {
        plane.visible = false;
      });
  });
  let frame = 0,
    visible = false,
    paused = false,
    p = 0,
    destination = 0,
    active = -1,
    last = 0,
    time = 0;
  let drag = null,
    yaw = 0,
    pitch = 0,
    hoverX = 0,
    hoverY = 0;
  let w, h, gw, gh, left, top;
  const cursor = new T.Vector2(-4, -4),
    ray = new T.Raycaster();
  const origin = new T.Vector3(),
    target = new T.Vector3(),
    tmp = new T.Vector3();
  function request() {
    if (visible && !frame) frame = requestAnimationFrame(render);
  }
  function render(now) {
    frame = 0;
    if (!visible) return;
    const dt = Math.min(0.055, (now - last) / 1000);
    last = now;
    if (!paused) time += dt;
    p = paused ? destination : T.MathUtils.damp(p, destination, 12, dt);
    if (Math.abs(destination - p) < 0.0003) p = destination;
    const station = Math.round(p),
      distance = Math.abs(station - p);
    const fly = Math.sin(Math.PI * distance) ** 2;
    const presence = 1 - T.MathUtils.smoothstep(distance, 0.12, 0.36);
    const focus = active >= 0 && station === 0 ? anchors[active] : null;
    const leg = Math.floor(p);
    route.getPoint(
      (leg + T.MathUtils.smoothstep(p - leg, 0.12, 0.88)) / (stops.length - 1),
      origin,
    );
    target.copy(origin).z -= 10;
    if (focus) target.lerp(focus, 0.27 * presence);
    camera.position.copy(origin);
    camera.position.x +=
      Math.sin(time * 0.39) * 0.17 +
      hoverX * 0.6 +
      yaw +
      fly * Math.sin(p * Math.PI) * 1.36;
    camera.position.y +=
      Math.cos(time * 0.45) * 0.1 - hoverY * 0.42 + pitch + fly * 0.55;
    camera.position.z -= (active >= 0 ? 0.52 : 0) * presence;
    camera.lookAt(target);
    camera.rotateZ(
      Math.sin(p * Math.PI) * 0.18 + Math.sin(time * 0.41) * 0.012,
    );
    camera.updateMatrixWorld();
    uniforms.clock.value = time;
    uniforms.speed.value = fly;
    cables.forEach((cable) => (cable.visible = fly > 0.005));
    uniforms.focus.value = 10 - fly * 4;
    uniforms.pointer.value.lerp(cursor, paused ? 1 : 0.14);
    panels.forEach((panel, i) => {
      const amount =
        1 - T.MathUtils.smoothstep(Math.abs(p - i - 1), 0.12, 0.43);
      panel.visible = amount > 0;
      panel.material.opacity = amount;
      panel.children[0].material.opacity = amount * 0.75;
      panel.rotation.y =
        (i % 2 ? 1 : -1) * (0.14 + 0.05 * Math.cos(time * 0.6)) +
        0.33 * (p - i - 1);
      panel.rotation.x = Math.sin(time * 0.53) * 0.034;
    });
    for (const { g, chapter, id, shell, halo, core } of nodes) {
      const factor = chapter === station ? presence : 0;
      g.visible = factor > 0.01;
      if (!g.visible) continue;
      const selected = active === id;
      g.scale.setScalar(
        factor * (selected ? 1.22 : 1) * (id === 2 ? 1.28 : 0.82),
      );
      shell.rotation.set(time * 0.31, time * 0.54, id);
      halo.rotation.set(
        Math.cos(time * 0.42 + id) * 0.86,
        Math.sin(time * 0.7) * 0.8,
        0,
      );
      core.scale.setScalar(0.77 + 0.12 * Math.sin(time * 2 + id));
      tmp.copy(g.position).project(camera);
      const button = buttons[id];
      const px = ((tmp.x + 1) * w) / 2 - left,
        py = ((1 - tmp.y) * h) / 2 - top;
      const half = compact.matches ? 51 : 66;
      button.style.left = T.MathUtils.clamp(px, half, gw - half) + "px";
      button.style.top =
        T.MathUtils.clamp(
          py + (chapter ? -1 : 1) * (compact.matches ? 22 : 40),
          15,
          gh - 15,
        ) + "px";
    }
    graph.style.setProperty("--arrival", presence);
    canvas.style.setProperty("--flight", fly);
    renderer.render(scene, camera);
    if (!paused) request();
  }
  function resize() {
    const rect = graph.getBoundingClientRect();
    const bounds = graph.closest(".hero").getBoundingClientRect();
    w = document.documentElement.clientWidth;
    h = bounds.height;
    gw = rect.width;
    gh = rect.height;
    left = rect.left;
    top = rect.top - bounds.top;
    if (!gw || !gh || !h) return;
    Object.assign(canvas.style, {
      left: -left + "px",
      top: -top + "px",
      width: w + "px",
      height: h + "px",
    });
    const ratio = Math.min(
      devicePixelRatio,
      compact.matches ? 1.6 : 1.45,
      Math.sqrt(2400000 / (w * h)),
    );
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.fov = T.MathUtils.radToDeg(2 * Math.atan((h * 0.525) / gw));
    camera.setViewOffset(
      w,
      h,
      w / 2 - left - gw / 2,
      h / 2 - top - gh / 2,
      w,
      h,
    );
    uniforms.scale.value = ratio * Math.min(1.45, gw / 565);
    request();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(graph);
  observer.observe(graph.closest(".hero"));
  window.addEventListener("resize", resize);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    request();
  }).observe(canvas);
  function hit(e) {
    const xy = new T.Vector2((e.offsetX / w) * 2 - 1, 1 - (e.offsetY / h) * 2);
    ray.setFromCamera(xy, camera);
    return ray
      .intersectObjects(pickable, false)
      .find(
        ({ object }) =>
          object.userData.chapter === Math.round(p) &&
          Math.abs(p - Math.round(p)) < 0.29,
      )?.object;
  }
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, y: e.clientY, yaw, pitch };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (drag) {
      yaw = T.MathUtils.clamp(
        drag.yaw - ((e.clientX - drag.x) * 9) / gw,
        -4,
        4,
      );
      pitch = T.MathUtils.clamp(
        drag.pitch + ((e.clientY - drag.y) * 6) / gh,
        -2.6,
        2.6,
      );
    } else if (!paused) {
      hoverX = e.offsetX / w - 0.5;
      hoverY = e.offsetY / h - 0.5;
      cursor.set(hoverX * 2, -hoverY * 2);
      canvas.style.cursor = hit(e) ? "zoom-in" : "grab";
    }
    request();
  };
  canvas.onpointerleave = () => {
    hoverX = hoverY = 0;
    cursor.set(-4, -4);
  };
  canvas.onpointerup = (e) => {
    if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) {
      const obj = hit(e);
      if (obj?.userData.panel) enlarge();
      else select(obj && obj.userData.id !== active ? obj.userData.id : -1);
    }
    drag = null;
  };
  canvas.onpointercancel = () => {
    drag = null;
  };
  return {
    update(next, stop, index) {
      if (Math.round(next) !== Math.round(destination)) yaw = pitch = 0;
      destination = next;
      paused = stop;
      active = index;
      request();
    },
  };
}
