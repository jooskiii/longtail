// Hover sounds, synthesised in the browser (no audio files): a short glassy
// ping per control. The pitch comes from where the control sits on the screen,
// left to right up a pentatonic scale of seven notes, one per prism colour, so
// moving across a row of buttons plays a little tune. Desktop only (fine
// pointer with hover); the audio starts on the first click or key press, as
// browsers require. On by default; the choice is remembered.

const NOTES = [493.88, 587.33, 659.25, 783.99, 880.0, 987.77, 1174.66]; // B4 D5 E5 G5 A5 B5 D6
const KEY = "longtailSound";
const finePointer = typeof matchMedia === "function" ? matchMedia("(hover: hover) and (pointer: fine)") : null;

let ctx: AudioContext | null = null;
let enabled = readPreference();
const listeners = new Set<(on: boolean) => void>();

function readPreference(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC({ latencyHint: "interactive" });
  return ctx;
}

/** Browsers only let audio start after a click or key press; call from one. */
function unlock() {
  if (!enabled) return;
  const c = audio();
  if (c && c.state !== "running") c.resume().catch(() => {});
}

export function soundAvailable(): boolean {
  return Boolean(window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext);
}

export function soundOn(): boolean {
  return enabled;
}

export function setSound(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* private mode: the choice lasts this visit */
  }
  if (on) audio()?.resume().then(() => ping(4)).catch(() => {});
  listeners.forEach((f) => f(on));
}

export function onSoundChange(f: (on: boolean) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** One ping: note index into the scale (wraps), a sine with a quiet bell partial, 4 ms in, ~140 ms out. */
export function ping(note: number, volume = 0.12, length = 0.14) {
  if (!enabled || !finePointer?.matches) return;
  const c = ctx;
  if (!c || c.state !== "running") return;
  const t = c.currentTime;
  const f = NOTES[((note % NOTES.length) + NOTES.length) % NOTES.length] * (1 + (Math.random() * 2 - 1) * 0.008);
  const out = c.createGain();
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(volume, t + 0.004);
  out.gain.exponentialRampToValueAtTime(0.0001, t + length);
  const body = c.createOscillator();
  body.frequency.value = f;
  const bell = c.createOscillator();
  bell.frequency.value = f * 2.76;
  const bellGain = c.createGain();
  bellGain.gain.value = 0.16;
  body.connect(out);
  bell.connect(bellGain).connect(out);
  out.connect(c.destination);
  for (const o of [body, bell]) {
    o.start(t);
    o.stop(t + length + 0.02);
  }
  body.onended = () => out.disconnect();
}

/** The note for a control: its horizontal centre, left to right across the window. */
export function pingFor(el: Element) {
  const box = el.getBoundingClientRect();
  const x = (box.left + box.width / 2) / Math.max(window.innerWidth, 1);
  ping(Math.min(NOTES.length - 1, Math.max(0, Math.floor(x * NOTES.length))));
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  document.addEventListener("keydown", unlock, { capture: true });
}
