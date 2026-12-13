// Subtle, zero-dependency Web Audio tactile sound effects (opt-in / toggleable)
const SOUND_STORAGE_KEY = "pf_rifqi_sound_fx_v1";

let audioCtx = null;

function getAudioCtx() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSoundEnabled() {
  if (typeof window === "undefined") return false;
  const val = window.localStorage.getItem(SOUND_STORAGE_KEY);
  // Enabled softly by default unless user explicitly muted
  return val !== "0";
}

export function setSoundEnabled(enabled) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? "1" : "0");
}

function playTone(freq, duration = 0.08, type = "sine", peakGain = 0.045, delay = 0) {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.015);
  } catch {
    // Gracefully ignore blocked autoplay or unsupported environments
  }
}

export function playSoftClick() {
  playTone(540, 0.045, "triangle", 0.025, 0);
}

export function playVaultUnlock() {
  // Warm subtle 2-note vault unlock harmonic
  playTone(440, 0.09, "sine", 0.035, 0);
  playTone(659.25, 0.14, "sine", 0.04, 0.065);
  playTone(880, 0.18, "triangle", 0.028, 0.13);
}

export function playVaultLock() {
  playTone(520, 0.07, "sine", 0.03, 0);
  playTone(349.23, 0.11, "sine", 0.03, 0.055);
}

export function playCelebrateChime() {
  playTone(523.25, 0.1, "sine", 0.035, 0);
  playTone(659.25, 0.11, "sine", 0.035, 0.07);
  playTone(783.99, 0.13, "sine", 0.038, 0.14);
  playTone(1046.5, 0.22, "triangle", 0.032, 0.21);
}
