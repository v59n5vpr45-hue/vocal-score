export interface DemoTrack {
  samples: Float32Array;
  sampleRate: number;
  title: string;
  subtitle: string;
}

interface DemoTone {
  midi: number;
  start: number; // beats
  duration: number;
}

const DEMO_BPM = 84;
const DEMO_MELODY: DemoTone[] = [
  { midi: 60, start: 0, duration: 0.5 },
  { midi: 62, start: 0.5, duration: 0.5 },
  { midi: 64, start: 1, duration: 1 },
  { midi: 67, start: 2, duration: 2 },
  { midi: 67, start: 4, duration: 0.5 },
  { midi: 64, start: 4.5, duration: 0.5 },
  { midi: 62, start: 5, duration: 1 },
  { midi: 60, start: 6, duration: 2 },
  { midi: 62, start: 8, duration: 0.5 },
  { midi: 64, start: 8.5, duration: 0.5 },
  { midi: 67, start: 9, duration: 1 },
  { midi: 69, start: 10, duration: 2 },
  { midi: 67, start: 12, duration: 1 },
  { midi: 64, start: 13, duration: 1 },
  { midi: 62, start: 14, duration: 0.5 },
  { midi: 60, start: 14.5, duration: 1.5 },
];

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Synthesize a short, human-ish "ah" vocal line. It is deliberately passed
 * through the same analyser as a microphone recording — there is no shortcut.
 */
export function createDemoTrack(sampleRate = 44100): DemoTrack {
  const beatSec = 60 / DEMO_BPM;
  const durationSec = 16 * beatSec + 1.1;
  const length = Math.ceil(durationSec * sampleRate);
  const samples = new Float32Array(length);
  let seed = 271828;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };

  for (const tone of DEMO_MELODY) {
    const start = tone.start * beatSec + 0.012 + random() * 0.012;
    const duration = tone.duration * beatSec - 0.035;
    const end = start + duration;
    const startIndex = Math.max(0, Math.floor(start * sampleRate));
    const endIndex = Math.min(length, Math.ceil(end * sampleRate));
    const baseFreq = midiToFreq(tone.midi) * Math.pow(2, (random() * 8) / 1200);
    const attack = 0.035;
    const release = 0.1;
    let phase = random() * Math.PI * 2;
    let noise = 0;
    let filteredNoise = 0;
    for (let i = startIndex; i < endIndex; i++) {
      const t = (i - startIndex) / sampleRate;
      const remaining = (endIndex - i) / sampleRate;
      if (t < 0 || t > duration) continue;

      const attackGain = Math.min(1, t / attack);
      const releaseGain = Math.min(1, remaining / release);
      const envelope = Math.pow(attackGain, 0.7) * Math.pow(releaseGain, 1.1);
      const vibratoDepth = 0.0035 * Math.min(1, Math.max(0, (t - 0.15) / 0.25));
      const vibrato = Math.sin(2 * Math.PI * 5.1 * t) * vibratoDepth;
      const drift = Math.sin(2 * Math.PI * 0.42 * t + tone.midi) * 0.0012;
      const frequency = baseFreq * (1 + vibrato + drift);
      phase += (2 * Math.PI * frequency) / sampleRate;

      // A soft glottal source with a mild "ah" formant tilt.
      const harmonic =
        Math.sin(phase) * 0.62 +
        Math.sin(phase * 2 + 0.12) * 0.23 +
        Math.sin(phase * 3 + 0.3) * 0.14 +
        Math.sin(phase * 4 + 0.6) * 0.075 +
        Math.sin(phase * 5 + 0.15) * 0.045 +
        Math.sin(phase * 6) * 0.025;

      noise = random() * 2;
      filteredNoise = filteredNoise * 0.86 + noise * 0.14;
      const breath = filteredNoise * 0.012 * (0.35 + Math.sin(Math.PI * Math.min(1, t / duration)) * 0.4);

      // Soft syllable onset gives the rhythm detector a real articulation cue.
      const onset = t < 0.024 ? (1 - t / 0.024) * filteredNoise * 0.09 : 0;
      samples[i] += (harmonic + breath + onset) * envelope;
    }
  }

  // Room-less but natural: a touch of reflected signal and a high-pass DC block.
  let previous = 0;
  let peak = 1e-6;
  for (let i = 0; i < length; i++) {
    const value = samples[i] - previous * 0.996;
    previous = samples[i];
    samples[i] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  const gain = 0.5 / peak;
  for (let i = 0; i < length; i++) samples[i] *= gain;

  return {
    samples,
    sampleRate,
    title: '暮色里的第一句',
    subtitle: '示例旋律 · 原创',
  };
}
