// Station sound: synthesized live with Web Audio. No audio files.
// Everything is quiet by design; the hum sits under the page, the rest are cues.
const KEY = "station-sound";
let ctx = null, master = null, noiseBuf = null;
let enabled = localStorage.getItem(KEY) !== "off";
let lastHover = 0;

function syncToggles() {
  document.querySelectorAll("[data-sound-toggle]").forEach((b) => {
    b.classList.toggle("on", enabled);
    b.setAttribute("aria-pressed", String(enabled));
    b.setAttribute("aria-label", enabled ? "Mute sound" : "Turn sound on");
    const label = b.querySelector("[data-sound-label]");
    if (label) label.textContent = enabled ? "Sound on" : "Sound off";
  });
}

function setEnabled(on, fade = 0.35) {
  enabled = on;
  localStorage.setItem(KEY, on ? "on" : "off");
  syncToggles();
  if (!ctx) return;
  if (on) ctx.resume();
  master.gain.setTargetAtTime(on ? 0.5 : 0, ctx.currentTime, fade / 3);
}

function noise() {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  return src;
}
function env(gain, t, peak, attack, release) {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
}
function tone(type, f0, f1, t, dur, peak, attack = 0.005) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env(g, t, peak, attack, dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + attack + dur + 0.05);
}
function sweep(from, to, dur, peak) {
  const t = ctx.currentTime;
  const src = noise(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
  bp.type = "bandpass"; bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(from, t);
  bp.frequency.exponentialRampToValueAtTime(to, t + dur * 0.7);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp).connect(g).connect(master);
  src.start(t, Math.random()); src.stop(t + dur + 0.05);
}

function startHum() {
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 170; lp.Q.value = 0.8;
  const hum = ctx.createGain(); hum.gain.value = 0.55;
  for (const [type, f, v] of [["sawtooth", 55, 0.05], ["sawtooth", 55.35, 0.05], ["sine", 110.2, 0.03]]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = f; g.gain.value = v;
    o.connect(g).connect(lp); o.start();
  }
  lp.connect(hum).connect(master);
  // slow breathing on the filter
  const lfo = ctx.createOscillator(), depth = ctx.createGain();
  lfo.frequency.value = 0.06; depth.gain.value = 55;
  lfo.connect(depth).connect(lp.frequency); lfo.start();
  // air: very low filtered noise
  const air = noise(); air.loop = true;
  const alp = ctx.createBiquadFilter(); alp.type = "lowpass"; alp.frequency.value = 320;
  const ag = ctx.createGain(); ag.gain.value = 0.045;
  air.connect(alp).connect(ag).connect(master); air.start();
}

export const sound = {
  // Must be called from a user gesture (the Enter click).
  start() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    startHum();
    setEnabled(enabled, 2.4);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) ctx.suspend(); else if (enabled) ctx.resume();
    });
  },
  toggle() { setEnabled(!enabled); },
  // one pulsar pulse: a soft radio thump with a faint click on top
  pulse(k = 1) {
    if (!ctx || !enabled) return;
    const t = ctx.currentTime;
    tone("sine", 150, 46, t, 0.22, 0.16 * k);
    const src = noise(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
    hp.type = "highpass"; hp.frequency.value = 2500;
    env(g, t, 0.025 * k, 0.002, 0.03);
    src.connect(hp).connect(g).connect(master);
    src.start(t, Math.random()); src.stop(t + 0.05);
  },
  hover() {
    if (!ctx || !enabled) return;
    const now = performance.now();
    if (now - lastHover < 70) return;
    lastHover = now;
    tone("sine", 1320, 1760, ctx.currentTime, 0.06, 0.035);
  },
  dock(dur) {
    if (!ctx || !enabled) return;
    sweep(260, 1900, dur, 0.1);
    tone("sine", 82, 58, ctx.currentTime, dur, 0.06, 0.3);
  },
  arrive() {
    if (!ctx || !enabled) return;
    const t = ctx.currentTime;
    tone("sine", 660, 660, t, 0.7, 0.05, 0.01);
    tone("sine", 990, 990, t + 0.07, 0.8, 0.04, 0.01);
    tone("triangle", 1980, 1980, t + 0.07, 0.25, 0.008, 0.01);
  },
  undock() {
    if (!ctx || !enabled) return;
    sweep(1600, 280, 1.3, 0.08);
  },
  tick() {
    if (!ctx || !enabled) return;
    tone("square", 2400, 2400, ctx.currentTime, 0.015, 0.012, 0.001);
  },
};

syncToggles();
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-sound-toggle]")) sound.toggle();
});
