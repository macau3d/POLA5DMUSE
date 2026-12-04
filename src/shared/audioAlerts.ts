type AlertKind = 'SIGNAL' | 'TP_HIT' | 'SL_HIT';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playAlertSound(kind: AlertKind): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, type: OscillatorType, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'SIGNAL') {
      playTone(587.33, 0, 0.14, 'sine', 0.08);
      playTone(880, 0.11, 0.18, 'sine', 0.09);
    } else if (kind === 'TP_HIT') {
      playTone(523.25, 0, 0.14, 'triangle', 0.09);
      playTone(659.25, 0.1, 0.14, 'triangle', 0.09);
      playTone(783.99, 0.2, 0.24, 'triangle', 0.1);
    } else {
      playTone(261.63, 0, 0.16, 'sine', 0.08);
      playTone(220.0, 0.15, 0.22, 'sine', 0.08);
    }
  } catch {
    // Ignore browser audio restrictions
  }
}
