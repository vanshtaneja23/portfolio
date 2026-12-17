// Station view: a procedural orbital station you explore. Click a module, the
// camera flies to it, and its panel opens. Built on Three.js (via import map).
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CSS3DRenderer, CSS3DObject } from "three/addons/renderers/CSS3DRenderer.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { sound } from "./sound.js?v=1";

window.__stationBooted = true;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const body = document.body;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const isMobile = () => innerWidth <= 760;
const easeIO = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
let dt = 0.016;
const ez = (k) => 1 - Math.pow(1 - k, dt * 60);

/* ------------------------------------------------------------------ boot */
const pctEl = $("[data-boot-pct]");
const bootBar = $(".boot-bar");
const bootStatus = $(".boot-status");
const enterBtn = $(".boot-enter");
let bootShown = 0, bootTarget = 0, ready = false, entered = false, built = false;
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function hiDPI(canvas) {
  const d = Math.min(devicePixelRatio || 1, 2);
  const w = canvas.width, h = canvas.height;
  canvas.width = w * d; canvas.height = h * d;
  const g = canvas.getContext("2d"); g.scale(d, d);
  return { g, w, h };
}
const bootTrace = hiDPI($(".boot-trace"));
const hudTrace = hiDPI($(".psr-trace"));
const hist = new Float32Array(160);
let histHead = 0;

function drawTrace({ g, w, h }, n) {
  g.clearRect(0, 0, w, h);
  g.strokeStyle = "rgba(255,255,255,0.08)"; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, h - 6); g.lineTo(w, h - 6); g.stroke();
  g.strokeStyle = "#a9c8ff"; g.lineWidth = 1.6; g.shadowColor = "#7fa8ff"; g.shadowBlur = 8;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const v = hist[(histHead - n + i + hist.length * 2) % hist.length];
    const x = (i / (n - 1)) * w, y = h - 6 - v * (h - 12);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke(); g.shadowBlur = 0;
}

/* -------------------------------------------------------------- renderer */
const stage = $("#stage");
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
/* Quality tiers. The page starts at a tier suited to the device, then steps
   down on its own if the measured frame rate says the device is struggling.
   ?q=0..3 pins a tier; ?debug shows the live numbers. */
const params = new URLSearchParams(location.search);
const TIERS = [
  { dpr: 1, shadows: false, bloom: false, bloomScale: 0 },
  { dpr: 1.25, shadows: false, bloom: true, bloomScale: 0.5 },
  { dpr: 1.5, shadows: true, bloom: true, bloomScale: 0.5 },
  { dpr: 2, shadows: true, bloom: true, bloomScale: 1 },
];
const pinned = params.has("q");
const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
let tier = pinned ? THREE.MathUtils.clamp(Math.round(+params.get("q")) || 0, 0, 3) : isMobile() ? (lowPower ? 1 : 2) : lowPower ? 2 : 3;
const PIXEL_BUDGET = 4.5e6; // caps 4K / 5K screens
const tierDpr = () => Math.max(0.75, Math.min(TIERS[tier].dpr, devicePixelRatio, Math.sqrt(PIXEL_BUDGET / (innerWidth * innerHeight))));
renderer.setPixelRatio(tierDpr());
renderer.setSize(innerWidth, innerHeight);
renderer.info.autoReset = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 5000);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.28;
const sun = new THREE.DirectionalLight(0xfff0dc, 2.3); sun.position.set(40, 26, 30); scene.add(sun);
const rim = new THREE.DirectionalLight(0x6f8cff, 1.3); rim.position.set(-40, 8, -30); scene.add(rim);
scene.add(new THREE.AmbientLight(0x1c2640, 0.35));
const shadows = !isMobile() && TIERS[tier].shadows;
if (shadows) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 140 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
}

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.7, 0.5, 0.86);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function applyQuality() {
  const q = TIERS[tier], dpr = tierDpr();
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(dpr);
  composer.setSize(innerWidth, innerHeight);
  if (q.bloom) bloom.setSize(Math.round(innerWidth * dpr * q.bloomScale), Math.round(innerHeight * dpr * q.bloomScale));
  if (!q.shadows && renderer.shadowMap.enabled) {
    // one-time switch: shaders recompile without the shadow lookups
    renderer.shadowMap.enabled = false;
    sun.castShadow = false;
    scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
  }
}
applyQuality();

// Frame-rate watchdog: two slow 2 s windows in a row drop one tier.
// It never drops below bloom-on unless things are really bad (< 24 fps),
// so a browser capped at 30 fps in low-power mode keeps most of the look.
const perf = { acc: 0, n: 0, slow: 0, wait: 3, fps: 60 };
function watchFrameRate(raw) {
  if (document.hidden || raw > 0.25) return;
  perf.acc += raw; perf.n++;
  if (perf.acc < 2) return;
  perf.fps = perf.n / perf.acc; perf.acc = 0; perf.n = 0;
  if (!entered || pinned || tier === 0) return;
  if (perf.wait > 0) { perf.wait -= 2; return; }
  const floor = perf.fps < 24 ? 0 : 1;
  perf.slow = perf.fps < 40 && tier > floor ? perf.slow + 1 : 0;
  if (perf.slow >= 2) { tier--; perf.slow = 0; perf.wait = 2; applyQuality(); }
}

/* -------------------------------------------------------------- textures */
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const radial = (stops) => canvasTex(256, 256, (g, w) => {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  stops.forEach(([o, c]) => gr.addColorStop(o, c));
  g.fillStyle = gr; g.fillRect(0, 0, w, w);
});
const glowTex = radial([[0, "rgba(255,255,255,1)"], [0.15, "rgba(255,255,255,0.6)"], [0.45, "rgba(255,255,255,0.12)"], [1, "rgba(255,255,255,0)"]]);
const softTex = radial([[0, "rgba(255,255,255,0.9)"], [0.35, "rgba(255,255,255,0.35)"], [0.7, "rgba(255,255,255,0.07)"], [1, "rgba(255,255,255,0)"]]);
const dotTex = radial([[0, "rgba(255,255,255,1)"], [0.4, "rgba(255,255,255,0.8)"], [1, "rgba(255,255,255,0)"]]);

const sprite = (tex, color, scale, opacity = 1) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  s.scale.setScalar(scale);
  return s;
};

/* ---------------------------------------------------------- environment */
function buildSky() {
  const band = V(0.25, 1, -0.35).normalize();
  const layer = (n, size, bandShare, bright) => {
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const c = new THREE.Color(), v = V();
    for (let i = 0; i < n; i++) {
      v.randomDirection();
      if (Math.random() < bandShare) {
        v.projectOnPlane(band).normalize();
        const gauss = (Math.random() + Math.random() + Math.random() - 1.5) * 0.16;
        v.addScaledVector(band, gauss).normalize();
      }
      v.multiplyScalar(1400 + Math.random() * 700);
      pos.set([v.x, v.y, v.z], i * 3);
      const tint = Math.random();
      c.setHSL(tint < 0.7 ? 0.6 : tint < 0.88 ? 0.08 : 0.0, tint < 0.7 ? 0.35 : 0.6, 0.75);
      const b = bright * (0.25 + Math.pow(Math.random(), 2.2) * 0.9);
      col.set([c.r * b, c.g * b, c.b * b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return new THREE.Points(geo, new THREE.PointsMaterial({
      size, sizeAttenuation: false, vertexColors: true, map: dotTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
  };
  const m = isMobile() ? 0.5 : 1;
  scene.add(layer(Math.round(7000 * m), 1.6, 0.6, 1.0));
  scene.add(layer(Math.round(900 * m), 3.2, 0.4, 1.6));

  // faint nebula glow along the band
  const hues = [0x5a2a9a, 0x1f3f9a, 0x2a7a9a, 0x7a2a6a, 0x23307a];
  for (let i = 0; i < 9; i++) {
    const v = V().randomDirection().projectOnPlane(band).normalize().multiplyScalar(1900);
    const s = sprite(softTex, hues[i % hues.length], 700 + Math.random() * 700, 0.16 + Math.random() * 0.14);
    s.position.copy(v);
    scene.add(s);
  }
}

const sunDir = V(40, 26, 30).normalize();
let planet;
// Value noise that tiles in x (so the texture wraps the sphere without a seam).
function tilingNoise(seedN) {
  const perm = new Uint16Array(512), val = new Float32Array(256);
  let st = seedN;
  const r = () => (st = (st * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 256; i++) { perm[i] = i; val[i] = r(); }
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const h = (x, y) => val[perm[(perm[x & 255] + (y & 255)) & 511]];
  const n = (x, y, px) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = h(x0, yi), b = h(x1, yi), c = h(x0, yi + 1), d = h(x1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  return (x, y, px, oct = 4) => {
    let sum = 0, amp = 0.5, f = 1, norm = 0;
    for (let i = 0; i < oct; i++) { sum += amp * n(x * f, y * f, px * f); norm += amp; f *= 2; amp *= 0.5; }
    return sum / norm;
  };
}

let clouds;
function buildPlanet() {
  const W = isMobile() ? 1024 : 1536, Ht = W / 2;
  const fbm = tilingNoise(11);
  // Neptune-like blues with a lavender band to tie into the palette
  const pal = [[0, [9, 20, 52]], [0.18, [22, 50, 112]], [0.36, [46, 92, 172]], [0.5, [98, 146, 218]],
    [0.6, [170, 196, 238]], [0.7, [128, 136, 214]], [0.84, [52, 62, 148]], [1, [16, 22, 64]]];
  const storms = [
    { u: 0.3, v: 0.63, rx: 0.06, ry: 0.032, spin: 5.5, tint: [232, 240, 255], k: 0.75 },
    { u: 0.74, v: 0.35, rx: 0.022, ry: 0.013, spin: 4.5, tint: [10, 16, 50], k: 0.7 },
    { u: 0.55, v: 0.7, rx: 0.012, ry: 0.007, spin: 3, tint: [220, 230, 255], k: 0.6 },
  ];
  const surf = document.createElement("canvas"); surf.width = W; surf.height = Ht;
  const cl = document.createElement("canvas"); cl.width = W / 2; cl.height = Ht / 2;
  const sd = surf.getContext("2d").createImageData(W, Ht), cd = cl.getContext("2d").createImageData(W / 2, Ht / 2);
  const c = [0, 0, 0];
  const lookup = (v) => {
    let i = 1; while (i < pal.length - 1 && pal[i][0] < v) i++;
    const [a0, A] = pal[i - 1], [b0, B] = pal[i], t = clamp01((v - a0) / (b0 - a0));
    c[0] = A[0] + (B[0] - A[0]) * t; c[1] = A[1] + (B[1] - A[1]) * t; c[2] = A[2] + (B[2] - A[2]) * t;
  };
  for (let y = 0; y < Ht; y++) {
    const lat = y / Ht, polar = 0.5 + 0.5 * Math.pow(Math.sin(lat * Math.PI), 0.6);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      let su = u, sv = lat, core = 0, tint = null;
      for (const s of storms) {
        let dx = u - s.u; dx -= Math.round(dx);
        const nx = dx / s.rx, ny = (lat - s.v) / s.ry, e = nx * nx + ny * ny;
        if (e < 1) {
          const ang = s.spin * (1 - e) * (1 - e), ca = Math.cos(ang), sa = Math.sin(ang);
          su = s.u + (nx * ca - ny * sa) * s.rx; sv = s.v + (nx * sa + ny * ca) * s.ry;
          core = Math.pow(1 - e, 2.2) * s.k; tint = s.tint;
        }
      }
      const warp = fbm(su * 6, sv * 22, 6, 4) - 0.5;
      const streak = fbm(su * 3, sv * 110, 3, 3) - 0.5;
      const b = sv + warp * 0.045 + streak * 0.01;
      let v = 0.5 + 0.32 * Math.sin(b * Math.PI * 9 + Math.sin(b * Math.PI * 3.3) * 1.7) + (fbm(su * 2, b * 16, 2, 3) - 0.5) * 0.7;
      lookup(clamp01(v));
      if (tint) for (let k = 0; k < 3; k++) c[k] += (tint[k] - c[k]) * core;
      const o = (y * W + x) * 4;
      sd.data[o] = c[0] * polar; sd.data[o + 1] = c[1] * polar; sd.data[o + 2] = c[2] * polar; sd.data[o + 3] = 255;
      if (!(x & 1) && !(y & 1)) {
        const q = fbm(su * 5, sv * 46, 5, 4);
        const a = Math.max(0, Math.min(1, (q - 0.56) / 0.16)) * (1 - core);
        const co = ((y >> 1) * (W >> 1) + (x >> 1)) * 4;
        cd.data[co] = 225; cd.data[co + 1] = 236; cd.data[co + 2] = 255; cd.data[co + 3] = a * 150;
      }
    }
  }
  surf.getContext("2d").putImageData(sd, 0, 0);
  cl.getContext("2d").putImageData(cd, 0, 0);
  const tex = new THREE.CanvasTexture(surf); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  const ctex = new THREE.CanvasTexture(cl); ctex.colorSpace = THREE.SRGBColorSpace; ctex.wrapS = THREE.RepeatWrapping;

  const seg = isMobile() ? [64, 40] : [128, 80];
  const sys = new THREE.Group();
  sys.position.set(70, -225, -190);
  sys.rotation.set(0.12, 0, 0.22);
  scene.add(sys);
  planet = new THREE.Mesh(new THREE.SphereGeometry(170, ...seg),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0, envMapIntensity: 0 }));
  sys.add(planet);
  clouds = new THREE.Mesh(new THREE.SphereGeometry(171.2, ...seg),
    new THREE.MeshStandardMaterial({ map: ctex, transparent: true, roughness: 1, metalness: 0, envMapIntensity: 0, depthWrite: false }));
  sys.add(clouds);

  const center = sys.position.clone();
  const atmoVS = `varying vec3 vN; varying vec3 vV; varying vec3 vW;
    void main(){ vec4 wp = modelMatrix*vec4(position,1.0); vW = wp.xyz; vN = normalize(mat3(modelMatrix)*normal);
    vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix*viewMatrix*wp; }`;
  // inner haze: fresnel rim, brighter on the day side, warm where day meets night
  sys.add(new THREE.Mesh(new THREE.SphereGeometry(174, ...seg), new THREE.ShaderMaterial({
    uniforms: { L: { value: sunDir } },
    vertexShader: atmoVS,
    fragmentShader: `uniform vec3 L; varying vec3 vN; varying vec3 vV;
      void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 4.5); float d = dot(vN, L);
      float lit = smoothstep(-0.3, 0.8, d); float tw = smoothstep(-0.25, 0.02, d) * smoothstep(0.3, 0.02, d);
      vec3 c = vec3(0.3, 0.58, 1.5) * lit * 1.1 + vec3(1.1, 0.5, 0.7) * tw * 0.3;
      gl_FragColor = vec4(c * f, 1.0); }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  })));
  // outer glow past the limb
  sys.add(new THREE.Mesh(new THREE.SphereGeometry(188, ...seg), new THREE.ShaderMaterial({
    uniforms: { L: { value: sunDir } },
    vertexShader: atmoVS,
    fragmentShader: `uniform vec3 L; varying vec3 vN; varying vec3 vV;
      void main(){ float g = pow(clamp(-dot(vN, vV) / 0.55, 0.0, 1.0), 3.5);
      float lit = smoothstep(-0.4, 0.7, dot(vN, L));
      gl_FragColor = vec4(vec3(0.3, 0.55, 1.4) * g * (0.05 + lit * 0.6), 1.0); }`,
    side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  })));
  // ring system, lit by the sun and shadowed by the planet
  const ring = new THREE.Mesh(new THREE.RingGeometry(212, 300, isMobile() ? 128 : 256, 1), new THREE.ShaderMaterial({
    uniforms: { L: { value: sunDir }, C: { value: center }, R: { value: 170 } },
    vertexShader: `varying vec3 vW; varying float vR;
      void main(){ vR = length(position.xy); vec4 wp = modelMatrix*vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform vec3 L; uniform vec3 C; uniform float R; varying vec3 vW; varying float vR;
      void main(){
        float t = (vR - 212.0) / 88.0;
        float bands = 0.5 + 0.22 * sin(t * 97.0) + 0.16 * sin(t * 233.0 + 1.3) + 0.12 * sin(t * 41.0 + 0.4);
        float gap = smoothstep(0.012, 0.03, abs(t - 0.64)) * (0.35 + 0.65 * smoothstep(0.004, 0.012, abs(t - 0.86)));
        float edge = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.88, t);
        float a = clamp(bands, 0.0, 1.0) * gap * edge * (0.25 + 0.4 * t);
        vec3 d = vW - C; float along = dot(d, L);
        float sh = along < 0.0 ? smoothstep(R * 0.96, R * 1.04, length(d - along * L)) : 1.0;
        vec3 col = mix(vec3(0.55, 0.64, 0.92), vec3(0.86, 0.84, 0.98), 0.5 + 0.5 * sin(t * 37.0));
        gl_FragColor = vec4(col * (0.06 + 1.1 * sh), a);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  ring.rotation.x = -Math.PI / 2;
  sys.add(ring);
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/* ---------------------------------------------------------------- pulsar */
const P = V(-60, 58, -250);
const toCam0 = V().sub(P).normalize();
const psr = {};
function buildPulsar() {
  const g = new THREE.Group(); g.position.copy(P); scene.add(g);
  psr.group = g;
  psr.core = new THREE.Mesh(new THREE.SphereGeometry(1.8, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.8, 3.6) }));
  g.add(psr.core);
  psr.halo = sprite(glowTex, 0x9fc0ff, 30, 0.9); g.add(psr.halo);
  psr.flare = sprite(glowTex, 0xcfe0ff, 120, 0); g.add(psr.flare);

  // spin axis chosen so one beam sweeps straight across the station once a turn
  const perp = V().crossVectors(toCam0, UP).normalize();
  const tiltRad = THREE.MathUtils.degToRad(64);
  const axis = toCam0.clone().applyAxisAngle(perp, tiltRad);
  const tilt = new THREE.Group(); tilt.quaternion.setFromUnitVectors(UP, axis); g.add(tilt);
  psr.spin = new THREE.Group(); tilt.add(psr.spin);
  psr.mag = new THREE.Group(); psr.mag.rotation.z = tiltRad; psr.spin.add(psr.mag);

  const beamMat = (k, len) => new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Color(0.55, 0.75, 1.6).multiplyScalar(k) }, flash: { value: 0 }, len: { value: len } },
    vertexShader: `uniform float len; varying float vT; varying vec3 vN; varying vec3 vV;
      void main(){ vT = position.y / len; vec4 wp = modelMatrix*vec4(position,1.0);
      vN = normalize(mat3(modelMatrix)*normal); vV = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform vec3 c; uniform float flash; varying float vT; varying vec3 vN; varying vec3 vV;
      void main(){ float edge = pow(abs(dot(vN, vV)), 1.6); float a = pow(1.0 - vT, 2.0) * edge * (0.6 + flash * 1.2);
      gl_FragColor = vec4(c * a, 1.0); }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  psr.beamMats = [];
  const cone = (r, len) => { const geo = new THREE.ConeGeometry(r, len, 48, 1, true); geo.rotateX(Math.PI); geo.translate(0, len / 2, 0); return geo; };
  for (const flip of [0, Math.PI]) {
    for (const [r, len, k] of [[10, 150, 0.55], [2.6, 130, 1.4]]) {
      const m = beamMat(k, len); psr.beamMats.push(m);
      const beam = new THREE.Mesh(cone(r, len), m);
      beam.rotation.x = flip;
      psr.mag.add(beam);
    }
  }
  // dipole field loops
  const loopMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 0.5, 1.2), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
  for (let i = 0; i < 4; i++) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(6 + i * 2.2, 0.05, 6, 80), loopMat);
    loop.rotation.y = (i * Math.PI) / 4;
    loop.scale.set(1, 1.6, 1);
    psr.mag.add(loop);
  }
  psr.angle = 0; psr.pulses = 0; psr.flash = 0; psr.armed = true;
  psr.light = new THREE.DirectionalLight(0xbfd6ff, 0);
  psr.light.position.copy(P);
  scene.add(psr.light);
}
const SPIN = 2.1; // rad/s → 2.99 s period
const beamDir = V();
function updatePulsar() {
  psr.angle += dt * SPIN;
  psr.spin.rotation.y = psr.angle;
  psr.group.updateMatrixWorld(true);
  beamDir.set(0, 1, 0).transformDirection(psr.mag.matrixWorld);
  const ang = beamDir.angleTo(toCam0);
  const f = Math.exp(-(ang * ang) / (2 * 0.13 * 0.13));
  psr.flash = f;
  if (f > 0.5 && psr.armed) { psr.pulses++; psr.armed = false; if (entered) sound.pulse(current ? 0.6 : 1); }
  if (f < 0.2) psr.armed = true;
  psr.flare.material.opacity = f * 0.95;
  psr.flare.scale.setScalar(90 + f * 160);
  psr.halo.scale.setScalar(28 + f * 14);
  psr.beamMats.forEach((m) => (m.uniforms.flash.value = f));
  psr.light.intensity = f * 1.4;
  bloom.strength = (isMobile() ? 0.6 : 0.7) + f * 0.4;
  hist[histHead] = f; histHead = (histHead + 1) % hist.length;
}

/* --------------------------------------------------------------- station */
// Seeded RNG so the station looks the same on every visit.
let seed = 1337;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const texOf = (c, srgb) => {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
};
const newCanvas = (S) => { const c = document.createElement("canvas"); c.width = c.height = S; return [c, c.getContext("2d")]; };

// Hull plating: panels of varied tone, seams, rivets, vents, hazard stripes.
function hullTextures() {
  const S = 512;
  const [col, g] = newCanvas(S), [hgt, h] = newCanvas(S);
  g.fillStyle = "#c9cdd4"; g.fillRect(0, 0, S, S);
  h.fillStyle = "#fff"; h.fillRect(0, 0, S, S);
  for (let y = 0; y < S;) {
    const hh = Math.min([32, 48, 64, 96][Math.floor(rand() * 4)], S - y);
    for (let x = 0; x < S;) {
      const ww = Math.min([32, 64, 96, 128][Math.floor(rand() * 4)], S - x);
      const v = 198 + Math.floor((rand() - 0.5) * 30);
      g.fillStyle = `rgb(${v},${v + 3},${v + 8})`; g.fillRect(x, y, ww, hh);
      g.fillStyle = "rgba(40,44,52,0.55)"; g.fillRect(x, y, ww, 1.5); g.fillRect(x, y, 1.5, hh);
      h.fillStyle = "#555"; h.fillRect(x, y, ww, 2); h.fillRect(x, y, 2, hh);
      g.fillStyle = "rgba(60,64,72,0.55)";
      for (const [rx, ry] of [[4, 4], [ww - 6, 4], [4, hh - 6], [ww - 6, hh - 6]]) g.fillRect(x + rx, y + ry, 2, 2);
      const r = rand();
      if (r < 0.07 && hh > 30) {
        for (let i = 7; i < hh - 6; i += 5) {
          g.fillStyle = "rgba(30,34,40,0.7)"; g.fillRect(x + 8, y + i, ww - 16, 2);
          h.fillStyle = "#333"; h.fillRect(x + 8, y + i, ww - 16, 2);
        }
      } else if (r < 0.11) {
        g.save(); g.beginPath(); g.rect(x + 6, y + hh - 14, ww - 12, 8); g.clip();
        g.fillStyle = "#1d1f24"; g.fillRect(x + 6, y + hh - 14, ww - 12, 8);
        g.fillStyle = "#e3b324";
        for (let i = -16; i < ww; i += 10) { g.beginPath(); g.moveTo(x + i, y + hh - 6); g.lineTo(x + i + 5, y + hh - 6); g.lineTo(x + i + 13, y + hh - 14); g.lineTo(x + i + 8, y + hh - 14); g.fill(); }
        g.restore();
      } else if (r < 0.18) {
        g.fillStyle = "rgba(80,86,98,0.3)"; g.fillRect(x + 6, y + 6, ww - 12, hh - 12);
        h.strokeStyle = "#777"; h.lineWidth = 2; h.strokeRect(x + 6, y + 6, ww - 12, hh - 12);
      } else if (r < 0.23) {
        g.fillStyle = "rgba(30,40,60,0.6)";
        for (let i = 0; i < 4; i++) g.fillRect(x + 8 + i * 7, y + 8, 5, 3);
      }
      x += ww;
    }
    y += hh;
  }
  return { map: texOf(col, true), bump: texOf(hgt, false) };
}
const HT = hullTextures();
function hullMat(color, rx, ry, metalness = 0.5, roughness = 0.45) {
  const map = HT.map.clone(), bump = HT.bump.clone();
  for (const t of [map, bump]) { t.repeat.set(rx, ry); t.needsUpdate = true; }
  return new THREE.MeshStandardMaterial({ color, map, bumpMap: bump, bumpScale: 1.4, metalness, roughness });
}

// Gold multi-layer insulation foil: crinkled facets.
function foilTexture() {
  const [c, g] = newCanvas(256);
  g.fillStyle = "#b4832c"; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 700; i++) {
    const x = rand() * 256, y = rand() * 256, s = 6 + rand() * 18;
    g.fillStyle = `hsla(${36 + rand() * 8}, 70%, ${28 + rand() * 50}%, 0.55)`;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + s * (rand() - 0.2), y + s * rand()); g.lineTo(x - s * rand(), y + s * (rand() - 0.3)); g.fill();
  }
  return texOf(c, true);
}
// Solar array: silicon cells, finger lines, silver bus bars, frame.
function solarTexture() {
  const [c, g] = newCanvas(512);
  g.fillStyle = "#c3c7cf"; g.fillRect(0, 0, 512, 512);
  const cols = 6, rows = 8, pad = 10, cw = (512 - pad * 2) / cols, ch = (512 - pad * 2) / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = pad + i * cw + 2, y = pad + j * ch + 2, w = cw - 4, hh = ch - 4;
    const gr = g.createLinearGradient(x, y, x + w, y + hh);
    gr.addColorStop(0, "#1b3a86"); gr.addColorStop(0.55, "#0d1f4f"); gr.addColorStop(1, "#122a66");
    g.fillStyle = gr; g.fillRect(x, y, w, hh);
    g.fillStyle = "rgba(120,150,220,0.25)";
    for (let k = y + 4; k < y + hh; k += 6) g.fillRect(x, k, w, 1);
    g.fillStyle = "rgba(200,210,230,0.6)"; g.fillRect(x + w / 3, y, 1.5, hh); g.fillRect(x + (2 * w) / 3, y, 1.5, hh);
  }
  return texOf(c, true);
}
// Radiator: ribbed white panels.
function radiatorTexture() {
  const [c, g] = newCanvas(256);
  g.fillStyle = "#eceef1"; g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 16) { g.fillStyle = "#b5bac2"; g.fillRect(x, 0, 2, 256); g.fillStyle = "#fafbfc"; g.fillRect(x + 2, 0, 3, 256); }
  return texOf(c, true);
}

const foil = foilTexture();
const M = {
  hull: hullMat(0xe8eaee, 2, 2),
  hullHub: hullMat(0xf0f2f5, 6, 3),
  hullSpine: hullMat(0x9ba2af, 1, 10, 0.65, 0.4),
  hullRing: hullMat(0xebedf1, 28, 2),
  hull2: hullMat(0x8f96a3, 1, 2, 0.65, 0.42),
  dark: new THREE.MeshStandardMaterial({ color: 0x1d2129, metalness: 0.6, roughness: 0.5 }),
  gold: new THREE.MeshStandardMaterial({ map: foil, bumpMap: foil, bumpScale: 3, metalness: 0.95, roughness: 0.34 }),
  panel: new THREE.MeshStandardMaterial({ map: solarTexture(), metalness: 0.55, roughness: 0.22, emissive: 0x06102a, emissiveIntensity: 0.4 }),
  radiator: new THREE.MeshStandardMaterial({ map: radiatorTexture(), metalness: 0.2, roughness: 0.5 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x0b1824, metalness: 1, roughness: 0.06 }),
};

const station = new THREE.Group();
scene.add(station);
const modules = {};
const ORDER = ["ion", "projects", "oss", "experience", "skills", "contact"];
const META = {
  ion: ["ION", "Command deck", "#6fd3ff"],
  projects: ["Projects", "Cargo bay", "#ff9a4a"],
  oss: ["Open source", "Comms array", "#b48cff"],
  experience: ["Experience", "Habitat ring", "#ffc27a"],
  skills: ["Skills", "Observatory", "#9fe8ff"],
  contact: ["Contact", "Beacon", "#5dffa8"],
  pulsar: ["Vela Pulsar", "~1,000 ly", "#a9c8ff"],
};
// one cargo container per pinned project; keys match data-proj in index.html
const PROJ = [
  { key: "leaderboard", name: "leaderboard-service", sub: "~18K reads/s · p99 under 14 ms", c: 0xff8a3d },
  { key: "contract", name: "contract-qa-eval", sub: "27→18% confidently wrong", c: 0x5aa8ff },
  { key: "dqn", name: "dqn-carracing", sub: "783 ± 128 on CarRacing-v3", c: 0xffd166 },
  { key: "neural", name: "Neural Playground", sub: "Backprop by hand, in your browser", c: 0xff6ad5 },
];
const containers = [];
let dishG;
function mod(id, center, anchor, dir, dist, parent = station) {
  const group = new THREE.Group(); group.userData.module = id; parent.add(group);
  modules[id] = { id, group, center, anchor, dir: dir.normalize(), dist, glows: [], hk: 1 };
  return modules[id];
}
const mesh = (geo, mat, parent, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
const cyl = (r, len, seg = 24) => new THREE.CylinderGeometry(r, r, len, seg);
const alongX = (m) => ((m.rotation.z = Math.PI / 2), m);
const alongZ = (m) => ((m.rotation.x = Math.PI / 2), m);
const glow = (m, hex, k) => {
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k) });
  mat.userData.base = mat.color.clone();
  if (m) m.glows.push(mat);
  return mat;
};
const hitbox = (m, r, x, y, z) => mesh(new THREE.SphereGeometry(r, 12, 8), new THREE.MeshBasicMaterial({ visible: false }), m.group, x, y, z);

const blinkers = [];
let ringSpin, beacon;
const txRings = [];

const tmpO = new THREE.Object3D();

/* Static parts that share a material and a parent become one mesh: same
   picture, far fewer draw calls. Anything animated on its own (it has
   userData, children, or a unique material) is left alone. */
function mergeStatic(root) {
  const parents = [];
  root.traverse((o) => { if (o.children.length > 1) parents.push(o); });
  let removed = 0;
  for (const parent of parents) {
    const buckets = new Map();
    for (const c of parent.children) {
      if (!c.isMesh || c.isInstancedMesh || c.children.length || Array.isArray(c.material)) continue;
      if (!c.visible || c.material.visible === false || Object.keys(c.userData).length) continue;
      const g = c.geometry;
      const sig = [c.material.uuid, g.index ? "i" : "n", Object.keys(g.attributes).sort().join(), c.castShadow, c.receiveShadow, c.renderOrder].join("|");
      if (!buckets.has(sig)) buckets.set(sig, []);
      buckets.get(sig).push(c);
    }
    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      const geos = list.map((m) => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); });
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const one = new THREE.Mesh(merged, list[0].material);
      one.castShadow = list[0].castShadow; one.receiveShadow = list[0].receiveShadow; one.renderOrder = list[0].renderOrder;
      list.forEach((m) => parent.remove(m));
      parent.add(one);
      removed += list.length - 1;
    }
  }
  return removed;
}
const litColor = (i) => {
  const on = Math.sin(i * 0.9) * 0.6 + rand() > 0.15;
  return on ? new THREE.Color(1, 0.95 - rand() * 0.15, 0.85 - rand() * 0.25) : new THREE.Color(0.06, 0.06, 0.08);
};
// rows of window lights hugging a sphere
function windowBand(r, lats, per, mat) {
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.17, 0.09, 0.05), mat, lats.length * per);
  let n = 0;
  for (const lat of lats) for (let i = 0; i < per; i++) {
    const lon = (i / per) * Math.PI * 2;
    tmpO.position.set(Math.cos(lat) * Math.cos(lon) * r, Math.sin(lat) * r, Math.cos(lat) * Math.sin(lon) * r);
    tmpO.lookAt(tmpO.position.x * 2, tmpO.position.y * 2, tmpO.position.z * 2);
    tmpO.updateMatrix();
    im.setMatrixAt(n, tmpO.matrix);
    im.setColorAt(n++, rand() < 0.12 ? new THREE.Color(0.5, 0.85, 1.25) : litColor(i));
  }
  return im;
}
// small boxes, handrails and antennas along the spine
function addGreebles() {
  const place = (mat, count, size) => {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, count);
    for (let i = 0; i < count; i++) {
      let x = -14.6 + rand() * 29.2;
      if (Math.abs(x) < 2.6 || Math.abs(x + 5) < 1.4) x = x < 0 ? x - 3 : x + 3;
      const a = rand() * Math.PI * 2;
      const sx = size * (0.4 + rand()), sy = size * (0.15 + rand() * 0.35), sz = size * (0.35 + rand() * 0.6);
      tmpO.position.set(x, Math.cos(a) * (0.5 + sy / 2), Math.sin(a) * (0.5 + sy / 2));
      tmpO.rotation.set(a, 0, 0); tmpO.scale.set(sx, sy, sz); tmpO.updateMatrix();
      im.setMatrixAt(i, tmpO.matrix);
    }
    station.add(im);
  };
  place(M.hull2, 90, 0.55);
  place(M.dark, 60, 0.35);
  place(M.hull, 40, 0.3);
  for (const a of [0.85, -0.85, Math.PI - 0.85]) alongX(mesh(cyl(0.022, 27, 6), M.hull, station, 0, Math.cos(a) * 0.66, Math.sin(a) * 0.66));
  for (let x = -13; x <= 13; x += 1.6) for (const a of [0.85, -0.85]) {
    const post = mesh(cyl(0.015, 0.18, 4), M.hull, station, x, Math.cos(a) * 0.58, Math.sin(a) * 0.58);
    post.rotation.x = a;
  }
}

function buildStation() {
  // spine + truss
  alongX(mesh(cyl(0.5, 31), M.hullSpine, station));
  addGreebles();
  for (let x = -14; x <= 14; x += 2.5) mesh(new THREE.TorusGeometry(0.6, 0.09, 6, 24), M.dark, station, x).rotation.y = Math.PI / 2;
  alongX(mesh(cyl(0.78, 2.4), M.gold, station, 3.8));
  alongX(mesh(cyl(0.78, 2.4), M.gold, station, -8.6));

  // solar arrays
  for (const x of [-15.6, 15.6]) {
    alongZ(mesh(cyl(0.2, 21), M.hull2, station, x));
    mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), M.dark, station, x);
    for (const z of [-8, -3.3, 3.3, 8]) {
      mesh(new THREE.BoxGeometry(3.6, 0.06, 4.3), M.panel, station, x, 0, z).rotation.z = 0.32;
    }
  }
  // radiators
  for (const z of [-2.8, 2.8]) {
    mesh(new THREE.BoxGeometry(1.8, 0.05, 3), M.radiator, station, 3.8, 0, z).rotation.x = z > 0 ? 0.2 : -0.2;
  }
  // running lights
  for (const [x, z, hex] of [[15.6, 10.5, 0xff3b30], [-15.6, -10.5, 0x30d158], [-15.6, 10.5, 0xffffff]]) {
    const mat = glow(null, hex, 3);
    mesh(new THREE.SphereGeometry(0.16, 12, 8), mat, station, x, 0, z);
    const s = sprite(glowTex, hex, 2.4, 0.9); s.position.set(x, 0, z); station.add(s);
    blinkers.push({ mat, s, base: mat.color.clone(), phase: Math.random() * 6 });
  }

  // ION — command deck hub
  const ion = mod("ion", V(0, 0, 0), V(0, 3.9, 0), V(0.45, 0.4, 1), 16);
  mesh(new THREE.SphereGeometry(2.4, isMobile() ? 40 : 64, isMobile() ? 28 : 40), M.hullHub, ion.group);
  mesh(new THREE.TorusGeometry(2.415, 0.03, 6, 160), glow(ion, 0x6fd3ff, 1.5), ion.group).rotation.x = Math.PI / 2;
  ion.group.add(windowBand(2.405, [-0.3, 0.3], 34, glow(ion, 0xfff0d8, 1.6)));
  mesh(new THREE.SphereGeometry(0.95, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), M.glass, ion.group, 0, 2.15);
  for (let i = 0; i < 6; i++) {
    const rib = mesh(new THREE.TorusGeometry(0.96, 0.025, 6, 32, Math.PI), M.dark, ion.group, 0, 2.15, 0);
    rib.rotation.y = (i * Math.PI) / 6;
  }
  mesh(new THREE.TorusGeometry(0.97, 0.06, 8, 48), M.dark, ion.group, 0, 2.15).rotation.x = Math.PI / 2;
  mesh(new THREE.TorusGeometry(0.99, 0.02, 6, 64), glow(ion, 0x6fd3ff, 1.6), ion.group, 0, 2.2).rotation.x = Math.PI / 2;
  for (const z of [-2.7, 2.7]) {
    alongZ(mesh(cyl(0.7, 1.4), M.hull2, ion.group, 0, 0, z));
    alongZ(mesh(cyl(0.78, 0.18), M.dark, ion.group, 0, 0, z + Math.sign(z) * 0.7));
    mesh(new THREE.TorusGeometry(0.62, 0.03, 6, 48), glow(ion, 0x6fd3ff, 1.6), ion.group, 0, 0, z + Math.sign(z) * 0.8);
  }
  for (const [x, z, len] of [[1.3, 1.0, 1.8], [-1.1, -1.2, 1.3], [0.4, -1.6, 1.0]]) {
    mesh(cyl(0.025, len, 6), M.hull2, ion.group, x, 1.9 + len / 2, z);
    mesh(new THREE.SphereGeometry(0.05, 8, 6), glow(ion, 0xff5a4a, 2), ion.group, x, 1.9 + len, z);
  }
  hitbox(ion, 3.2, 0, 0.3, 0);

  // EXPERIENCE — habitat ring
  const exp = mod("experience", V(-5, 0, 0), V(-5, 8.9, 0), V(1.1, 0.45, 1), 29);
  exp.group.position.set(-5, 0, 0);
  ringSpin = new THREE.Group(); exp.group.add(ringSpin);
  mesh(new THREE.TorusGeometry(7.2, 0.62, isMobile() ? 16 : 24, isMobile() ? 120 : 200), M.hullRing, ringSpin).rotation.y = Math.PI / 2;
  const winMat = glow(exp, 0xffd9a8, 1.3);
  const N = 84;
  const wins = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), winMat, N * 4);
  const o = new THREE.Object3D(); let k = 0;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    for (const side of [-0.63, 0.63]) {
      o.position.set(side, Math.cos(a) * 7.2, Math.sin(a) * 7.2); o.rotation.set(a, 0, 0); o.scale.set(0.03, 0.2, 0.3);
      o.updateMatrix(); wins.setMatrixAt(k, o.matrix); wins.setColorAt(k++, litColor(i));
    }
    for (const xo of [-0.26, 0.26]) {
      o.position.set(xo, Math.cos(a) * 7.83, Math.sin(a) * 7.83); o.rotation.set(a, 0, 0); o.scale.set(0.22, 0.03, 0.3);
      o.updateMatrix(); wins.setMatrixAt(k, o.matrix); wins.setColorAt(k++, litColor(i));
    }
  }
  ringSpin.add(wins);
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2;
    mesh(cyl(0.2, 6.4, 12), M.hull2, ringSpin, 0, Math.cos(a) * 3.9, Math.sin(a) * 3.9).rotation.x = a;
  }
  alongX(mesh(cyl(1.1, 1.9), M.hull, exp.group));
  for (const x of [-0.96, 0.96]) mesh(new THREE.TorusGeometry(1.12, 0.035, 6, 64), glow(exp, 0xffc27a, 1.4), exp.group, x).rotation.y = Math.PI / 2;
  for (const x of [-1.25, 1.25]) alongX(mesh(cyl(1.25, 0.25), M.gold, exp.group, x));

  // PROJECTS — cargo bay, one container per project
  const pr = mod("projects", V(6.6, -1.6, 0), V(8.6, -2.8, 1.4), V(0.25, -0.3, 1), 14);
  for (const z of [-0.95, 0.95]) mesh(new THREE.BoxGeometry(5.4, 0.12, 0.22), M.dark, pr.group, 6.6, -0.88, z);
  for (const x of [4.3, 8.9]) mesh(cyl(0.12, 0.5, 8), M.hull2, pr.group, x, -0.62, 0);
  PROJ.forEach((pj, i) => {
    const cg = new THREE.Group(); cg.position.set(4.8 + i * 1.2, -1.5, 0); cg.userData.project = pj.key; pr.group.add(cg);
    mesh(new THREE.BoxGeometry(1.05, 1.05, 2.4), M.hull2, cg);
    const band = glow(pr, pj.c, 1.9), cap = glow(pr, pj.c, 2.2);
    mesh(new THREE.BoxGeometry(1.07, 0.14, 2.42), band, cg);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.06, 1.06, 2.41)), new THREE.LineBasicMaterial({ color: new THREE.Color(pj.c).multiplyScalar(1.1) }));
    cg.add(edges);
    mesh(new THREE.CircleGeometry(0.22, 24), cap, cg, 0, 0, 1.215);
    containers.push({ ...pj, css: "#" + new THREE.Color(pj.c).getHexString(), group: cg, mats: [band, cap], out: 0 });
  });
  hitbox(pr, 2.9, 6.6, -1.5, 0);

  // OPEN SOURCE — comms dish transmitting outward
  const oss = mod("oss", V(10, 4.3, 0), V(10, 7.6, 0), V(0.4, 0.3, 1), 16);
  mesh(cyl(0.18, 3.6, 10), M.hull2, oss.group, 10, 2.2, 0);
  const dish = new THREE.Group(); dish.position.set(10, 4, 0); oss.group.add(dish); dishG = dish;
  dish.quaternion.setFromUnitVectors(UP, V(0.35, 0.8, 0.55).normalize());
  const cap = new THREE.SphereGeometry(2.3, 48, 16, 0, Math.PI * 2, 0, 0.72);
  cap.rotateX(Math.PI); cap.translate(0, 2.3, 0);
  mesh(cap, new THREE.MeshStandardMaterial({ color: 0xe8ebf0, metalness: 0.35, roughness: 0.4, side: THREE.DoubleSide }), dish);
  mesh(new THREE.TorusGeometry(2.3 * Math.sin(0.72), 0.05, 6, 64), glow(oss, 0xb48cff, 2.2), dish, 0, 2.3 - 2.3 * Math.cos(0.72)).rotation.x = Math.PI / 2;
  mesh(cyl(0.05, 1.7, 6), M.dark, dish, 0, 0.85, 0);
  mesh(new THREE.SphereGeometry(0.14, 16, 8), glow(oss, 0xb48cff, 4.5), dish, 0, 1.75, 0);
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xb48cff).multiplyScalar(2.4), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const r = mesh(new THREE.TorusGeometry(1, 0.035, 6, 72), mat, dish, 0, 1.8, 0);
    r.rotation.x = Math.PI / 2;
    txRings.push({ r, mat, off: i / 3 });
  }
  hitbox(oss, 2.6, 10, 4.4, 0);

  // SKILLS — observatory aimed at the pulsar
  const sk = mod("skills", V(-11, 1.7, 0), V(-11, 4.8, 0), V(-0.65, 0.35, 1), 14);
  mesh(cyl(1.2, 1.1), M.hull2, sk.group, -11, 0.85, 0);
  mesh(new THREE.SphereGeometry(1.25, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), M.hull, sk.group, -11, 1.4, 0);
  mesh(new THREE.TorusGeometry(1.26, 0.05, 6, 48), glow(sk, 0x9fe8ff, 1.8), sk.group, -11, 1.42, 0).rotation.x = Math.PI / 2;
  const base = V(-11, 2.1, 0), aim = P.clone().sub(base).normalize();
  const scope = new THREE.Group(); scope.position.copy(base); scope.quaternion.setFromUnitVectors(UP, aim); sk.group.add(scope);
  mesh(cyl(0.42, 3.8), M.hull, scope, 0, 1.5, 0);
  mesh(new THREE.TorusGeometry(0.44, 0.08, 8, 32), M.dark, scope, 0, 3.4, 0).rotation.x = Math.PI / 2;
  mesh(new THREE.CircleGeometry(0.36, 32), glow(sk, 0x9fe8ff, 3), scope, 0, 3.41, 0).rotation.x = -Math.PI / 2;
  hitbox(sk, 2.3, -11, 1.8, 0);

  // CONTACT — beacon blinking in time with the pulsar
  const ct = mod("contact", V(2.6, -3.3, 0), V(1.8, -6.1, 0), V(0.5, -0.15, 1), 13);
  mesh(cyl(0.12, 4.2, 10), M.hull2, ct.group, 2.6, -2.5, 0);
  mesh(new THREE.BoxGeometry(0.06, 1.1, 0.7), M.dark, ct.group, 2.6, -3.9, 0);
  const bMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5dffa8).multiplyScalar(2) });
  mesh(new THREE.SphereGeometry(0.34, 20, 12), bMat, ct.group, 2.6, -4.8, 0);
  const bHalo = sprite(glowTex, 0x5dffa8, 3, 0.8); bHalo.position.set(2.6, -4.8, 0); ct.group.add(bHalo);
  beacon = { mat: bMat, halo: bHalo, base: new THREE.Color(0x5dffa8) };
  hitbox(ct, 1.6, 2.6, -4.2, 0);

  // the pulsar is clickable too
  const pz = mod("pulsar", P.clone(), P.clone().add(V(0, 7, 0)), toCam0.clone().applyAxisAngle(UP, 0.9).add(V(0, 0.25, 0)), 85, scene);
  hitbox(pz, 9, P.x, P.y, P.z);
}

/* ------------------------------------------------------------------ tags */
const tagLayer = $(".tags");
for (const id of [...ORDER, "pulsar"]) {
  const [name, sub, c] = META[id];
  const b = document.createElement("button");
  b.type = "button"; b.className = "tag behind"; b.style.setProperty("--c", c); b.dataset.open = id; b.tabIndex = -1;
  b.innerHTML = `<i></i>${name} <small>${sub}</small>`;
  tagLayer.appendChild(b);
}
const tagEls = Object.fromEntries($$(".tag").map((t) => [t.dataset.open, t]));
const proj = V();
let hovered = null, hoveredProj = null, hoverKey = "";
function updateTags() {
  const W = innerWidth, H = innerHeight;
  for (const id in tagEls) {
    const el = tagEls[id], m = modules[id];
    if (!m) continue;
    proj.copy(m.anchor).project(camera);
    const off = proj.z > 1 || Math.abs(proj.x) > 1.1 || Math.abs(proj.y) > 1.1;
    el.classList.toggle("behind", off);
    if (off) continue;
    el.style.transform = `translate3d(${((proj.x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-proj.y * 0.5 + 0.5) * H).toFixed(1)}px, 0) translate(-50%, -50%)`;
    el.classList.toggle("hot", hovered === id);
  }
}

/* ---------------------------------------------------------------- camera */
const orbit = { theta: 0.62, phi: 1.16, r: 44, tTheta: 0.62, tPhi: 1.16, tR: 44, sway: 0 };
const curTgt = V();
let mode = "boot";
let current = null;
const tmpF = V(), tmpR = V(), tmpU = V();

function basis(pos, tgt) {
  tmpF.copy(tgt).sub(pos).normalize();
  tmpR.crossVectors(tmpF, UP).normalize();
  tmpU.crossVectors(tmpR, tmpF).normalize();
}
const halfTan = () => Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));

function orbitPose(outP, outT) {
  const r = orbit.r * (isMobile() ? 1.55 : 1);
  outP.setFromSphericalCoords(r, orbit.phi + Math.sin(orbit.sway * 0.7) * 0.06, orbit.theta + Math.sin(orbit.sway) * 0.32);
  outT.set(0, 0, 0);
  basis(outP, outT);
  const ht = halfTan();
  // composition: station sits right of the hero text on desktop, below it on mobile
  const off = isMobile() ? tmpU.clone().multiplyScalar(r * ht * 0.3) : tmpR.clone().multiplyScalar(-r * ht * camera.aspect * 0.27);
  outP.add(off); outT.add(off);
}
function focusPose(m, outP, outT) {
  const s = screens[m.id];
  outP.copy(s.cam); outT.copy(s.tgt);
}

const fly = { fp: V(), ft: V(), tp: V(), tt: V(), t: 0, dur: 1, done: null };
function flyTo(p, t, dur, done) {
  fly.fp.copy(camera.position); fly.ft.copy(curTgt);
  fly.tp.copy(p); fly.tt.copy(t);
  fly.t = 0; fly.dur = reduce ? 0.001 : dur; fly.done = done;
  mode = "fly"; body.classList.add("flying");
}
function updateFly() {
  fly.t = Math.min(1, fly.t + dt / fly.dur);
  const e = easeIO(fly.t);
  camera.position.lerpVectors(fly.fp, fly.tp, e);
  camera.position.y += Math.sin(Math.PI * e) * Math.min(fly.fp.distanceTo(fly.tp) * 0.12, 14);
  curTgt.lerpVectors(fly.ft, fly.tt, e);
  if (fly.intro) { camera.fov = 42 + (1 - e) * 28; camera.updateProjectionMatrix(); }
  if (fly.t >= 1) { body.classList.remove("flying"); const d = fly.done; fly.done = null; d && d(); }
}

/* ---------------------------------------------------------------- panels */
const panels = Object.fromEntries($$(".panel").map((p) => [p.id, p]));
const panelNav = $(".panel-nav");
Object.values(panels).forEach((p) => { p.removeAttribute("hidden"); p.tabIndex = -1; p.setAttribute("aria-hidden", "true"); });
panelNav.removeAttribute("hidden");

/* --------------------------------------------------------------- monitors */
// Every module has a real monitor mounted on it. From orbit the screens glow
// with their channel card; click one and the camera flies square onto it and
// the page shows up on the screen itself, the way a TV in the scene would.
const SW = 2.1, SH = 2.8; // screen size in world units (3:4, portrait)
// where each monitor hangs (station coords) and the point on the module its arm bolts to
const MONITORS = {
  ion: { at: V(2.3, 3.4, 2.6), arm: V(1.1, 1.7, 0.9) },
  experience: { at: V(-2.3, 4.7, 3.8), arm: V(-4.4, 0.5, 0.5) },
  projects: { at: V(6.6, -4.7, 2.4), arm: V(6.6, -2.3, 0.3) },
  oss: { at: V(12.3, 2.1, 2.6), arm: V(10.2, 1.2, 0.3) },
  skills: { at: V(-8.5, 4.5, 2.6), arm: V(-10.2, 2.4, 0.6) },
  contact: { at: V(0.1, -5.5, 2.6), arm: V(1.7, -3.6, 0.3) },
  // out in deep space beside the pulsar, scaled up to suit it; no arm, it floats
  pulsar: { beside: P, side: 19, out: 10, scale: 8 },
};
const panelsRoot = $(".panels");
const css = new CSS3DRenderer();
css.setSize(innerWidth, innerHeight);
css.domElement.className = "screens";
document.body.appendChild(css.domElement);
const cssScene = new THREE.Scene();
const screens = {};
for (const id in panels) {
  const el = panels[id];
  const obj = new CSS3DObject(el);
  obj.visible = false;
  el.style.pointerEvents = "none";
  cssScene.add(obj);
  screens[id] = { el, obj, g: null, a: 0, D: 5, cam: V(), tgt: V(), n: V(), up: V(), rect: { x: 0, y: 0, w: 0, h: 0 } };
}

// Every screen gets a channel strip; titles get the tuning effect; rows get a stagger index.
for (const id in panels) {
  const el = panels[id];
  const n = String(ORDER.indexOf(id) + 1).padStart(2, "0");
  const rx = document.createElement("div");
  rx.className = "rx"; rx.setAttribute("aria-hidden", "true");
  rx.innerHTML = `<span class="rx-dot"></span><span><b>${id === "pulsar" ? "PSR J0835−4510" : "CH " + n}</b> · ${META[id][1]}</span><span class="rx-sig"><i style="--h:3px"></i><i style="--h:5px"></i><i style="--h:7px"></i><i style="--h:9px"></i><i style="--h:11px"></i></span>`;
  el.prepend(rx);
  const cue = document.createElement("div");
  cue.className = "scroll-cue"; cue.setAttribute("aria-hidden", "true");
  cue.innerHTML = "<span>Scroll for more ↓</span>";
  el.append(cue);
  el.addEventListener("scroll", () => markEnd(el), { passive: true });
  el.querySelectorAll(":scope > h2, :scope > .eyebrow").forEach((x) => x.setAttribute("data-decode", ""));
  [...el.children].forEach((c, i) => c.style.setProperty("--i", Math.min(i, 10)));
}

function markEnd(el) { el.classList.toggle("at-end", el.scrollTop + el.clientHeight >= el.scrollHeight - 6); }

const GLYPHS = "▖▗▘▙▚▛▜▝▞▟░▒#/\\<>01";
function decode(el) {
  const text = el.dataset.text ?? (el.dataset.text = el.textContent);
  const chars = [...text], t0 = performance.now(), dur = 700;
  const at = chars.map((_, i) => (i / chars.length) * 0.55 + Math.random() * 0.45);
  const tick = (now) => {
    const p = (now - t0) / dur;
    if (p >= 1) { el.textContent = text; return; }
    el.textContent = chars.map((ch, i) => (ch === " " || p > at[i] ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join("");
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// The channel card a screen shows while you're not tuned in.
function idleTexture(id) {
  const [name, sub, color] = META[id];
  const ch = id === "pulsar" ? "PSR" : "CH " + String(ORDER.indexOf(id) + 1).padStart(2, "0");
  return canvasTex(384, 512, (g, w, h) => {
    g.fillStyle = "#04060b"; g.fillRect(0, 0, w, h);
    let gr = g.createRadialGradient(w / 2, h * 0.38, 10, w / 2, h * 0.38, w * 0.9);
    gr.addColorStop(0, color + "88"); gr.addColorStop(0.6, color + "22"); gr.addColorStop(1, "#04060b00");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.textBaseline = "alphabetic";
    g.font = '500 17px "Geist Mono", monospace'; g.letterSpacing = "3px";
    g.fillStyle = color; g.textAlign = "left"; g.fillText(ch, 28, 46);
    g.textAlign = "right"; g.fillText("● ON AIR", w - 28, 46);
    g.fillStyle = "rgba(255,255,255,0.12)"; g.fillRect(28, 62, w - 56, 1);
    g.letterSpacing = "0px"; g.textAlign = "center"; g.fillStyle = "#ffffff";
    let size = 86;
    g.font = `400 ${size}px "Instrument Serif", Georgia, serif`;
    while (g.measureText(name).width > w - 56 && size > 40) g.font = `400 ${(size -= 4)}px "Instrument Serif", Georgia, serif`;
    g.fillText(name, w / 2, h * 0.5);
    g.font = '500 16px "Geist Mono", monospace'; g.letterSpacing = "4px";
    g.fillStyle = "rgba(220,228,245,0.7)"; g.fillText(sub.toUpperCase(), w / 2, h * 0.5 + 40);
    g.fillStyle = color; g.fillText("CLICK TO TUNE IN →", w / 2, h - 44);
    g.letterSpacing = "0px";
    for (let y = 0; y < h; y += 3) { g.fillStyle = "rgba(255,255,255,0.035)"; g.fillRect(0, y, w, 1); }
    gr = g.createRadialGradient(w / 2, h / 2, w * 0.35, w / 2, h / 2, w * 0.85);
    gr.addColorStop(0, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,0.55)");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}

function buildMonitors() {
  const shell = new THREE.MeshStandardMaterial({ color: 0x1b1f27, metalness: 0.55, roughness: 0.42 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x343a46, metalness: 0.75, roughness: 0.32 });
  const q = new THREE.Quaternion();
  for (const id in MONITORS) {
    const m = modules[id], spec = MONITORS[id], s = screens[id];
    const n = (spec.n || m.dir).clone().normalize();
    const right = V().crossVectors(UP, n).normalize(), up = V().crossVectors(n, right);
    const g = new THREE.Group();
    // `right` is screen-right once the camera faces the monitor, so the pulsar sits to its left
    if (spec.beside) g.position.copy(spec.beside).addScaledVector(n, spec.out).addScaledVector(right, spec.side);
    else g.position.copy(spec.at);
    g.scale.setScalar(spec.scale || 1);
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, n));
    m.group.add(g);
    mesh(new RoundedBoxGeometry(SW + 0.34, SH + 0.34, 0.24, 4, 0.09), shell, g);
    mesh(new RoundedBoxGeometry(SW * 0.62, SH * 0.5, 0.36, 3, 0.08), trim, g, 0, 0, -0.22);
    for (let i = 0; i < 7; i++) mesh(new THREE.BoxGeometry(0.14, 0.03, 0.12), trim, g, -0.72 + i * 0.24, SH / 2 + 0.17, 0);
    mesh(new THREE.BoxGeometry(0.46, 0.05, 0.02), trim, g, -SW / 2 + 0.32, -SH / 2 - 0.09, 0.125);
    mesh(new THREE.SphereGeometry(0.035, 10, 8), glow(m, META[id][2], 2.6), g, SW / 2 - 0.1, -SH / 2 - 0.09, 0.125);
    const screenMat = new THREE.MeshBasicMaterial({ map: idleTexture(id), color: new THREE.Color(1.45, 1.45, 1.45) });
    screenMat.userData.base = screenMat.color.clone();
    m.glows.push(screenMat);
    mesh(new THREE.PlaneGeometry(SW, SH), screenMat, g, 0, 0, 0.122);
    g.updateMatrixWorld(true);
    s.g = g; s.n.copy(n); s.up.copy(up); s.sc = spec.scale || 1;
    s.q = g.getWorldQuaternion(q.clone());
    if (!spec.arm) continue;
    // the arm: from the back of the monitor to the module
    const a = g.localToWorld(V(0, 0, -0.4)), b = spec.arm.clone(), len = a.distanceTo(b);
    const arm = mesh(cyl(0.07, len, 12), trim, m.group);
    arm.position.copy(a).add(b).multiplyScalar(0.5);
    arm.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
    mesh(new THREE.SphereGeometry(0.12, 14, 10), shell, m.group, b.x, b.y, b.z);
    mesh(new THREE.SphereGeometry(0.1, 14, 10), shell, m.group, a.x, a.y, a.z);
    if (shadows) g.traverse((o) => { if (o.isMesh && o.material.isMeshStandardMaterial) o.castShadow = o.receiveShadow = true; });
  }
}

// Frame the current screen: the camera faces it square-on, close enough that
// it fills most of the view and 1 CSS px lands on ~1 screen px (sharp text).
function layout(id) {
  const s = screens[id];
  if (!s || !s.g) return;
  const W = innerWidth, H = innerHeight, mob = isMobile(), t2 = 2 * halfTan();
  const sw = SW * s.sc, sh = SH * s.sc;
  // short landscape screens (phones on their side): use the full band between
  // the arrows and the top edge, and fit more text per pixel
  const short = !mob && H < 560;
  const fill = short ? (H - 76) / H : mob ? 0.66 : 0.8, lift = short ? 28 / H : 0.03;
  const D = Math.max(sh / (fill * t2), sw / ((mob ? 0.92 : 0.9) * t2 * (W / H)));
  const visH = D * t2;
  const elH = Math.round((sh / visH) * H), elW = Math.round((elH * sw) / sh);
  const cssH = short ? Math.max(elH, 400) : elH, cssW = Math.round((cssH * sw) / sh);
  s.el.style.width = cssW + "px"; s.el.style.height = cssH + "px";
  body.classList.toggle("short", short);
  const Sc = s.g.getWorldPosition(V()).addScaledVector(s.n, 0.125 * s.sc);
  const yoff = lift * visH;
  s.tgt.copy(Sc).addScaledVector(s.up, -yoff);
  s.cam.copy(s.tgt).addScaledVector(s.n, D);
  s.D = D;
  s.obj.position.copy(Sc); s.obj.quaternion.copy(s.q); s.obj.scale.setScalar(sh / cssH);
  s.rect = { x: (W - elW) / 2, y: H / 2 - lift * H - elH / 2, w: elW, h: elH };
  markEnd(s.el);
}

function updateScreens() {
  for (const id in screens) {
    const s = screens[id];
    const want = current !== id ? 0 : mode === "fly" ? clamp((fly.t - 0.5) / 0.5, 0, 1) : 1;
    s.a += (want - s.a) * ez(current === id ? 0.25 : 0.2);
    if (s.a < 0.004) s.a = 0;
    s.obj.visible = s.a > 0;
    if (!s.obj.visible) continue;
    s.el.style.opacity = s.a.toFixed(3);
    s.el.style.pointerEvents = current === id && mode === "focus" ? "auto" : "none";
  }
}
const clamp = THREE.MathUtils.clamp;
function tuneIn(id) {
  const el = panels[id];
  el.classList.remove("on"); void el.offsetWidth; el.classList.add("on");
  markEnd(el);
  sound.arrive();
  if (!reduce) el.querySelectorAll("[data-decode]").forEach(decode);
}

function showProject(key) {
  const el = panels.projects.querySelector(`[data-proj="${key}"]`);
  if (!el) return;
  panels.projects.scrollTo({ top: el.offsetTop - 64, behavior: reduce ? "auto" : "smooth" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}
function open(id, project) {
  const m = modules[id];
  if (!m || !entered || !screens[id].g) return;
  if (current === id) { if (project) showProject(project); return; }
  for (const k in panels) { panels[k].classList.remove("on"); panels[k].setAttribute("aria-hidden", k === id ? "false" : "true"); }
  panels[id].scrollTop = 0;
  current = id;
  hovered = hoveredProj = null; body.classList.remove("hovering");
  body.classList.add("focused");
  history.replaceState(null, "", "#" + id);
  layout(id);
  const p = V(), t = V();
  focusPose(m, p, t);
  const dur = 1.3 + Math.min(camera.position.distanceTo(p) / 120, 1.4);
  sound.dock(dur);
  flyTo(p, t, dur, () => { mode = "focus"; tuneIn(id); if (project) setTimeout(() => showProject(project), 650); });
  setTimeout(() => panels[id].focus({ preventScroll: true }), 300);
}
function home() {
  if (!current) return;
  panels[current].setAttribute("aria-hidden", "true");
  current = null;
  body.classList.remove("focused");
  history.replaceState(null, "", location.pathname + location.search);
  const p = V(), t = V();
  orbitPose(p, t);
  sound.undock();
  flyTo(p, t, 1.6, () => (mode = "orbit"));
}
function step(dir) {
  const i = ORDER.indexOf(current);
  open(ORDER[i < 0 ? 0 : (i + dir + ORDER.length) % ORDER.length]);
}
document.addEventListener("click", (e) => {
  const o = e.target.closest("[data-open]");
  if (o) { e.preventDefault(); open(o.dataset.open); return; }
  if (e.target.closest("[data-home]")) { e.preventDefault(); home(); return; }
  const s = e.target.closest("[data-step]");
  if (s) step(+s.dataset.step);
});
addEventListener("keydown", (e) => {
  if (!entered) { if (e.key === "Enter" && ready) { e.preventDefault(); enter(); } return; }
  if (e.key === "Escape") home();
  if (current && e.key === "ArrowRight") step(1);
  if (current && e.key === "ArrowLeft") step(-1);
  const el = openScreen();
  const by = { ArrowDown: 70, ArrowUp: -70, PageDown: 0.85, PageUp: -0.85, " ": 0.85 }[e.key];
  if (el && by && !e.target.closest?.("a, button")) {
    e.preventDefault();
    el.scrollBy({ top: Math.abs(by) < 1 ? by * el.clientHeight : by, behavior: reduce ? "auto" : "smooth" });
  }
});

/* ------------------------------------------------------- screen scrolling */
// The open screen lives inside a CSS 3D transform, and iOS Safari won't
// scroll an overflow box there natively. Wheel, touch and keys drive it here.
const glide = { v: 0, y: 0, t: 0, on: false };
const openScreen = () => (mode === "focus" && current ? panels[current] : null);
function scrollScreen(px) { const el = openScreen(); if (el) el.scrollTop += px; }
addEventListener("wheel", (e) => {
  if (!openScreen()) return;
  e.preventDefault();
  glide.v = 0;
  scrollScreen(e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1));
}, { passive: false });
addEventListener("touchstart", (e) => {
  if (!openScreen() || e.touches.length !== 1 || e.target.closest(".panel-nav, .bar")) return;
  glide.on = true; glide.v = 0; glide.y = e.touches[0].clientY; glide.t = performance.now();
}, { passive: true });
addEventListener("touchmove", (e) => {
  if (!glide.on) return;
  e.preventDefault();
  const y = e.touches[0].clientY, now = performance.now(), dy = glide.y - y;
  scrollScreen(dy);
  glide.v = glide.v * 0.2 + (dy / Math.max(8, now - glide.t)) * 16.7 * 0.8; // px per 60 fps frame
  glide.y = y; glide.t = now;
}, { passive: false });
addEventListener("touchend", () => { if (glide.on && performance.now() - glide.t > 90) glide.v = 0; glide.on = false; });
addEventListener("touchcancel", () => { glide.on = false; glide.v = 0; });
function updateGlide() {
  if (glide.on || !glide.v) return;
  if (!openScreen()) { glide.v = 0; return; }
  scrollScreen(glide.v * dt * 60);
  glide.v *= Math.pow(0.94, dt * 60);
  if (Math.abs(glide.v) < 0.25) glide.v = 0;
}

/* --------------------------------------------------------------- picking */
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pointer = { x: 0, y: 0, down: false, moved: 0, lx: 0, ly: 0 };
function pick(cx, cy) {
  ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(Object.values(modules).map((m) => m.group), true);
  let first = null;
  for (const h of hits) {
    let o = h.object, project = null;
    while (o && !o.userData.module) { if (o.userData.project) project = o.userData.project; o = o.parent; }
    if (!o) continue;
    const id = o.userData.module;
    if (project && (!first || first.id === "projects")) return { id, project };
    if (!first) first = { id, project: null };
  }
  return first;
}
const cv = renderer.domElement;
cv.addEventListener("pointerdown", (e) => {
  pointer.down = true; pointer.moved = 0; pointer.lx = e.clientX; pointer.ly = e.clientY;
  cv.setPointerCapture(e.pointerId);
});
cv.addEventListener("pointermove", (e) => {
  pointer.x = (e.clientX / innerWidth) * 2 - 1; pointer.y = (e.clientY / innerHeight) * 2 - 1;
  if (pointer.down) {
    const dx = e.clientX - pointer.lx, dy = e.clientY - pointer.ly;
    pointer.moved += Math.abs(dx) + Math.abs(dy);
    pointer.lx = e.clientX; pointer.ly = e.clientY;
    if (mode === "orbit" && pointer.moved > 4) {
      body.classList.add("dragging");
      orbit.tTheta -= dx * 0.005;
      orbit.tPhi = THREE.MathUtils.clamp(orbit.tPhi - dy * 0.004, 0.55, 2.1);
    }
    return;
  }
  if (e.pointerType === "mouse") { pickAt.x = e.clientX; pickAt.y = e.clientY; pickAt.dirty = true; }
});
const pickAt = { x: 0, y: 0, dirty: false };
function hoverPick() {
  if (!pickAt.dirty) return;
  pickAt.dirty = false;
  if (entered && mode !== "fly") {
    const hit = pick(pickAt.x, pickAt.y);
    hovered = hit && (hit.id !== current || hit.project) ? hit.id : null;
    const before = hoverKey;
    hoveredProj = (hovered && hit.project) || null;
    hoverKey = hovered ? hovered + (hoveredProj || "") : "";
    if (hoverKey && hoverKey !== before) sound.hover();
    body.classList.toggle("hovering", !!hovered);
  }
}
cv.addEventListener("pointerup", (e) => {
  pointer.down = false; body.classList.remove("dragging");
  if (pointer.moved > 6 || !entered || mode === "fly") return;
  const hit = pick(e.clientX, e.clientY);
  const id = hit && hit.id;
  if (hit && (hit.id !== current || hit.project)) open(hit.id, hit.project);
  else if (!id && current) home();
});
cv.addEventListener("wheel", (e) => {
  if (mode !== "orbit") return;
  orbit.tR = THREE.MathUtils.clamp(orbit.tR + e.deltaY * 0.03, 26, 62);
}, { passive: true });

/* ----------------------------------------------------------------- loop */
const clock = new THREE.Clock();
const rotEl = $('[data-psr="rot"]'), pulseEl = $('[data-psr="pulses"]');
const psrBox = $(".psr");
let t = 0;
const goalP = V(), goalT = V();

let ringSpeed = 0.1, txPhase = 0;
const dishQ = new THREE.Quaternion(), dishDir = V(), dishWorld = V();

/* --------------------------------------------------------------- reticle */
const ret = $(".reticle"), retName = $(".reticle-label b"), retSub = $(".reticle-label span");
let retKey = "";
const retPos = V();
function updateReticle() {
  const show = hovered && mode !== "fly";
  ret.classList.toggle("on", !!show);
  if (!show) { retKey = ""; return; }
  let radius, name, sub, color;
  const cont = hoveredProj && containers.find((c) => c.key === hoveredProj);
  if (cont) {
    cont.group.getWorldPosition(retPos); radius = 1.45;
    name = cont.name; sub = cont.sub; color = cont.css;
  } else {
    const m = modules[hovered];
    retPos.copy(m.sphere.center); radius = m.sphere.radius * 0.8;
    [name, sub, color] = META[hovered];
    sub += hovered === "pulsar" ? " · click to observe" : " · click to dock";
  }
  const key = hovered + (hoveredProj || "");
  if (key !== retKey) {
    retKey = key; retName.textContent = name; retSub.textContent = sub;
    ret.style.setProperty("--c", color);
    ret.classList.remove("snap"); void ret.offsetWidth; ret.classList.add("snap");
  }
  const dist = camera.position.distanceTo(retPos);
  retPos.project(camera);
  const r = Math.max(30, (radius / (dist * halfTan())) * (innerHeight / 2));
  const x = (retPos.x * 0.5 + 0.5) * innerWidth, y = (-retPos.y * 0.5 + 0.5) * innerHeight;
  ret.style.width = ret.style.height = `${(r * 2).toFixed(1)}px`;
  ret.style.transform = `translate3d(${(x - r).toFixed(1)}px, ${(y - r).toFixed(1)}px, 0)`;
  if (current) {
    const R = screens[current].rect;
    if (x + r > R.x - 10 && x - r < R.x + R.w && y + r > R.y && y - r < R.y + R.h) { ret.classList.remove("on"); return; }
  }
  ret.classList.toggle("flip", x + r + 300 > innerWidth);
}

function animateStation() {
  ringSpeed += ((hovered === "experience" ? 0.65 : 0.1) - ringSpeed) * ez(0.04);
  ringSpin.rotation.x += dt * ringSpeed;
  txPhase += dt * (hovered === "oss" ? 1.1 : 0.42);
  if (hovered === "oss") { dishG.getWorldPosition(dishWorld); dishDir.copy(camera.position).sub(dishWorld).normalize(); }
  else dishDir.set(0.35 + Math.sin(t * 0.13) * 0.45, 0.8, 0.55 + Math.cos(t * 0.09) * 0.4).normalize();
  dishQ.setFromUnitVectors(UP, dishDir);
  dishG.quaternion.slerp(dishQ, ez(hovered === "oss" ? 0.06 : 0.02));
  planet.rotation.y += dt * 0.004;
  clouds.rotation.y += dt * 0.0062;
  txRings.forEach((x) => {
    const p = (txPhase + x.off) % 1;
    x.r.position.y = 1.8 + p * 8;
    x.r.scale.setScalar(0.5 + p * 2.6);
    x.mat.opacity = Math.pow(1 - p, 1.6) * 0.8;
  });
  blinkers.forEach((b) => {
    const on = Math.sin(t * 2.4 + b.phase) > 0.85 ? 1 : 0.12;
    b.mat.color.copy(b.base).multiplyScalar(on); b.s.material.opacity = on * 0.9;
  });
  const f = psr.flash;
  beacon.mat.color.copy(beacon.base).multiplyScalar(1.2 + f * 5);
  beacon.halo.scale.setScalar(2.4 + f * 7);
  beacon.halo.material.opacity = 0.5 + f * 0.5;
  for (const id in modules) {
    const m = modules[id];
    m.hk += ((hovered === id ? 1.9 : 1) - m.hk) * ez(0.15);
    m.glows.forEach((mat) => mat.color.copy(mat.userData.base).multiplyScalar(m.hk));
  }
  for (const c of containers) {
    const on = hoveredProj === c.key;
    c.out += ((on ? 1 : 0) - c.out) * ez(0.12);
    c.group.position.z = c.out * 1.3;
    c.group.rotation.x = Math.sin(c.out * Math.PI) * 0.06;
    c.mats.forEach((mat) => mat.color.multiplyScalar(1 + c.out * 0.9));
  }
}

let shadowTick = 0;
const debugEl = params.has("debug") ? Object.assign(document.createElement("pre"), { className: "debug" }) : null;
if (debugEl) document.body.appendChild(debugEl);
let debugT = 0;
function drawDebug(raw) {
  if ((debugT += raw) < 0.5) return;
  debugT = 0;
  const i = renderer.info;
  debugEl.textContent = `${perf.fps.toFixed(0)} fps · tier ${tier}${pinned ? " (pinned)" : ""} · dpr ${renderer.getPixelRatio().toFixed(2)}\n` +
    `${i.render.calls} draw calls · ${(i.render.triangles / 1000).toFixed(0)}k tris · ${perf.merged ?? 0} meshes merged\n` +
    `shadows ${renderer.shadowMap.enabled ? "on" : "off"} · bloom ${TIERS[tier].bloom ? TIERS[tier].bloomScale + "x" : "off"}`;
}
function frame() {
  const raw = clock.getDelta();
  dt = Math.min(raw, 0.1);
  watchFrameRate(raw);
  renderer.info.reset();
  t += dt;
  updatePulsar();
  if (built) animateStation();

  updateGlide();
  if (mode === "orbit" || mode === "boot") {
    if (!pointer.down && !reduce) orbit.sway += dt * 0.09;
    orbit.theta += (orbit.tTheta - orbit.theta) * ez(0.06);
    orbit.phi += (orbit.tPhi - orbit.phi) * ez(0.06);
    orbit.r += (orbit.tR - orbit.r) * ez(0.08);
    orbitPose(goalP, goalT);
    if (mode === "boot") goalP.multiplyScalar(4.2).add(V(0, 30, 0));
    camera.position.copy(goalP); curTgt.copy(goalT);
  } else if (mode === "fly") {
    updateFly();
  } else if (mode === "focus") {
    focusPose(modules[current], goalP, goalT);
    basis(goalP, goalT);
    goalP.addScaledVector(tmpR, pointer.x * 0.03 * screens[current].D).addScaledVector(tmpU, -pointer.y * 0.02 * screens[current].D);
    camera.position.lerp(goalP, ez(0.05));
    curTgt.lerp(goalT, ez(0.08));
  }
  camera.lookAt(curTgt);
  if (built) hoverPick();
  updateTags();
  if (built) updateReticle();

  // HUD
  const f = psr.flash;
  rotEl.textContent = Math.floor(psr.angle / (Math.PI * 2));
  pulseEl.textContent = psr.pulses;
  psrBox.style.setProperty("--flash", f.toFixed(3));
  if (!entered) {
    bootShown += (bootTarget - bootShown) * ez(0.08);
    if (bootTarget === 100 && bootShown > 99.4) bootShown = 100;
    pctEl.textContent = Math.round(bootShown);
    bootBar.style.setProperty("--p", bootShown.toFixed(1));
    if (bootShown === 100 && !ready) {
      ready = true; enterBtn.disabled = false;
      bootStatus.textContent = "Pulsar locked · period 2.99 s";
      enterBtn.focus({ preventScroll: true });
    }
    drawTrace(bootTrace, 160);
  } else if (!isMobile()) {
    drawTrace(hudTrace, 120);
  }

  if (renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = tier >= 3 || (++shadowTick & 1) === 0;
  if (TIERS[tier].bloom) composer.render(); else renderer.render(scene, camera);
  if (debugEl) drawDebug(raw);
  updateScreens();
  css.render(cssScene, camera);
  panelsRoot.style.setProperty("--flash", f.toFixed(3));
  requestAnimationFrame(frame);
}

function enter() {
  if (entered || !ready) return;
  entered = true;
  sound.start();
  body.classList.add("entered");
  $(".boot").classList.add("gone");
  // aim with the 42° lens the flight lands on, or the camera snaps when the warp ends
  const p = V(), tt = V(), warp = camera.fov;
  camera.fov = 42; orbitPose(p, tt); camera.fov = warp;
  fly.intro = true;
  flyTo(p, tt, 3.6, () => {
    fly.intro = false;
    camera.fov = 42; camera.updateProjectionMatrix();
    mode = "orbit";
    const h = location.hash.slice(1);
    if (modules[h]) setTimeout(() => open(h), 250);
  });
}
enterBtn.addEventListener("click", enter);

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  applyQuality();
  css.setSize(innerWidth, innerHeight);
  if (current) layout(current);
});

/* ----------------------------------------------------------------- build */
buildPulsar();
requestAnimationFrame(frame);
const bootLog = $(".boot-log");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Each line is a real build step; the short floor keeps it readable on fast machines.
async function bootStep(text, pct, work) {
  const li = document.createElement("li"); li.textContent = text; bootLog.appendChild(li);
  const t0 = performance.now();
  await nextFrame();
  const detail = await work();
  await sleep(Math.max(0, (reduce ? 0 : 260) - (performance.now() - t0)));
  if (detail) li.textContent = `${text} · ${detail}`;
  li.classList.add("done");
  bootTarget = pct;
}
(async function build() {
  bootTarget = 6;
  await bootStep("Generating star field", 28, () => { buildSky(); return `${isMobile() ? "3,950" : "7,900"} stars`; });
  await bootStep("Rendering gas giant", 46, () => { buildPlanet(); return "atmosphere scattering"; });
  await bootStep("Assembling station", 70, () => { buildStation(); perf.merged = mergeStatic(station); return "6 modules"; });
  built = true;
  scene.updateMatrixWorld(true);
  for (const id in modules) modules[id].sphere = new THREE.Box3().setFromObject(modules[id].group).getBoundingSphere(new THREE.Sphere());
  if (shadows) station.traverse((o) => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial) o.castShadow = o.receiveShadow = true; }); bootTarget = 75; await nextFrame();
  await bootStep("Tuning monitors", 88, async () => {
    try { await Promise.all(['400 80px "Instrument Serif"', '500 16px "Geist Mono"'].map((f) => document.fonts.load(f))); } catch (e) { /* fall back to system fonts */ }
    buildMonitors();
    perf.merged += mergeStatic(station);
    scene.updateMatrixWorld(true);
    return `${Object.keys(MONITORS).length} channels`;
  });
  await bootStep("Compiling shaders", 100, async () => {
    try { await renderer.compileAsync(scene, camera); } catch (e) { /* compile lazily instead */ }
  });
})();
