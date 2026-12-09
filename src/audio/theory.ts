import type { DetectedNote, KeyMode, KeySignature } from '../types';

export interface KeyInfo {
  tonic: number;
  mode: KeyMode;
  vexflow: string;
  display: string;
  short: string;
  letter: string;
  sharps: number; // > 0 means sharp key, < 0 flat key
  scale: number[];
  accidentals: Map<string, number>;
}

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];

// Preferred enharmonic spellings keep the key signature readable.
const MAJOR_KEYS: Record<number, { name: string; letter: string; fifths: number }> = {
  0: { name: 'C', letter: 'C', fifths: 0 },
  1: { name: 'Db', letter: 'D', fifths: -5 },
  2: { name: 'D', letter: 'D', fifths: 2 },
  3: { name: 'Eb', letter: 'E', fifths: -3 },
  4: { name: 'E', letter: 'E', fifths: 4 },
  5: { name: 'F', letter: 'F', fifths: -1 },
  6: { name: 'F#', letter: 'F', fifths: 6 },
  7: { name: 'G', letter: 'G', fifths: 1 },
  8: { name: 'Ab', letter: 'A', fifths: -4 },
  9: { name: 'A', letter: 'A', fifths: 3 },
  10: { name: 'Bb', letter: 'B', fifths: -2 },
  11: { name: 'B', letter: 'B', fifths: 5 },
};

const MINOR_KEYS: Record<number, { name: string; letter: string; fifths: number }> = {
  0: { name: 'Am', letter: 'A', fifths: 0 },
  1: { name: 'Bbm', letter: 'B', fifths: -5 },
  2: { name: 'Bm', letter: 'B', fifths: 2 },
  3: { name: 'Cm', letter: 'C', fifths: -3 },
  4: { name: 'C#m', letter: 'C', fifths: 4 },
  5: { name: 'Dm', letter: 'D', fifths: -1 },
  6: { name: 'D#m', letter: 'D', fifths: 6 },
  7: { name: 'Em', letter: 'E', fifths: 1 },
  8: { name: 'Fm', letter: 'F', fifths: -4 },
  9: { name: 'F#m', letter: 'F', fifths: 3 },
  10: { name: 'Gm', letter: 'G', fifths: -2 },
  11: { name: 'G#m', letter: 'G', fifths: 5 },
};

export function getKeyInfo(key: KeySignature): KeyInfo {
  const def = key.mode === 'major' ? MAJOR_KEYS[key.tonic] : MINOR_KEYS[key.tonic];
  const steps = key.mode === 'major' ? MAJOR_STEPS : MINOR_STEPS;
  const tonicLetterIndex = LETTERS.indexOf(def.letter);
  const accidentals = new Map<string, number>();
  for (let degree = 0; degree < 7; degree++) {
    const letter = LETTERS[(tonicLetterIndex + degree) % 7];
    const naturalPc = LETTER_PC[(tonicLetterIndex + degree) % 7];
    const targetPc = (key.tonic + steps[degree]) % 12;
    let diff = ((targetPc - naturalPc + 6 + 12) % 12) - 6;
    if (diff > 2) diff -= 12;
    if (diff < -2) diff += 12;
    accidentals.set(letter, diff);
  }
  return {
    ...key,
    vexflow: def.name,
    display: `${def.name.replace('m', '')} ${key.mode === 'major' ? '大调' : '小调'}`,
    short: def.name,
    letter: def.letter,
    sharps: def.fifths,
    scale: steps.map((step) => (key.tonic + step) % 12),
    accidentals,
  };
}

export const KEY_OPTIONS: KeySignature[] = [
  ...Array.from({ length: 12 }, (_, tonic) => ({ tonic, mode: 'major' as const })),
  ...Array.from({ length: 12 }, (_, tonic) => ({ tonic, mode: 'minor' as const })),
];

export const SOLFEGE = ['do', 're', 'mi', 'fa', 'sol', 'la', 'si'];
export const SOLFEGE_ZH = ['哆', '来', '咪', '发', '嗦', '啦', '西'];
const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

export function midiToName(midi: number, preferFlats = false): string {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const octave = Math.floor(Math.round(midi) / 12) - 1;
  return `${(preferFlats ? FLAT_NAMES : SHARP_NAMES)[pc]}${octave}`;
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function frequencyToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

export function keyPrefersFlats(key: KeySignature): boolean {
  return getKeyInfo(key).sharps < 0;
}

export interface SpelledPitch {
  key: string;
  letter: string;
  accidental: number;
  octave: number;
}

/** Spell a MIDI note in the key, using the correct diatonic letter. */
export function spellMidi(midi: number, key: KeySignature): SpelledPitch {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const info = getKeyInfo(key);
  const scale = info.scale;
  const degree = scale.indexOf(pc);
  let letter = 'C';
  let accidental = 0;

  if (degree >= 0) {
    const tonicLetterIndex = LETTERS.indexOf(info.letter);
    letter = LETTERS[(tonicLetterIndex + degree) % 7];
    const naturalPc = LETTER_PC[(tonicLetterIndex + degree) % 7];
    accidental = ((pc - naturalPc + 18) % 12) - 6;
    if (accidental === -6) accidental = 6;
  } else if (info.sharps < 0) {
    // Chromatic note in a flat key: spell it as a lowered diatonic degree when possible.
    const flatMap: Record<number, [string, number]> = {
      1: ['D', -1],
      3: ['E', -1],
      6: ['G', -1],
      8: ['A', -1],
      10: ['B', -1],
    };
    let found = false;
    for (const [targetPc, spelling] of Object.entries(flatMap)) {
      if (Number(targetPc) === pc) {
        letter = spelling[0];
        accidental = spelling[1];
        found = true;
        break;
      }
    }
    if (!found) {
      letter = SHARP_NAMES[pc].replace('♯', '')[0] ?? LETTERS[0];
      accidental = SHARP_NAMES[pc].includes('♯') ? 1 : 0;
    }
  } else {
    const sharpMap: Record<number, [string, number]> = {
      1: ['C', 1],
      3: ['D', 1],
      6: ['F', 1],
      8: ['G', 1],
      10: ['A', 1],
    };
    const spelling = sharpMap[pc];
    if (spelling) {
      letter = spelling[0];
      accidental = spelling[1];
    } else {
      letter = FLAT_NAMES[pc].replace('♭', '')[0] ?? LETTERS[0];
      accidental = FLAT_NAMES[pc].includes('♭') ? -1 : 0;
    }
  }

  const octave = Math.floor(rounded / 12) - 1;
  return {
    key: `${letter.toLowerCase()}/${octave}`,
    letter,
    accidental,
    octave,
  };
}

export function accidentalGlyph(value: number): string {
  if (value <= -2) return 'bb';
  if (value === -1) return 'b';
  if (value === 1) return '#';
  if (value >= 2) return '##';
  return '';
}

/** Krumhansl-Schmuckler key finding on duration-weighted pitch classes. */
export function detectKey(notes: DetectedNote[]): { key: KeySignature; confidence: number } {
  const majorProfile = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minorProfile = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const histogram = new Array(12).fill(0) as number[];
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    const pc = ((note.midi % 12) + 12) % 12;
    const emphasis = i === 0 || i === notes.length - 1 ? 1.6 : 1;
    histogram[pc] += (note.endSec - note.startSec) * emphasis;
  }
  const total = histogram.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i < 12; i++) histogram[i] /= total;

  const correlate = (profile: number[], tonic: number) => {
    const rotated = profile.map((_, i) => profile[(i - tonic + 12) % 12]);
    const meanP = rotated.reduce((a, b) => a + b, 0) / 12;
    const meanH = histogram.reduce((a, b) => a + b, 0) / 12;
    let num = 0;
    let dP = 0;
    let dH = 0;
    for (let i = 0; i < 12; i++) {
      const p = rotated[i] - meanP;
      const h = histogram[i] - meanH;
      num += p * h;
      dP += p * p;
      dH += h * h;
    }
    return num / (Math.sqrt(dP * dH) || 1);
  };

  let best: { key: KeySignature; score: number } = {
    key: { tonic: 0, mode: 'major' },
    score: -1,
  };
  const scores: number[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as const) {
      const score = correlate(mode === 'major' ? majorProfile : minorProfile, tonic);
      scores.push(score);
      if (score > best.score) best = { key: { tonic, mode }, score };
    }
  }
  const sorted = [...scores].sort((a, b) => b - a);
  const margin = sorted[0] - sorted[1];
  const confidence = Math.max(0.2, Math.min(0.98, 0.55 + margin * 2.5));
  return { key: best.key, confidence };
}

export function jianpuDegree(midi: number, key: KeySignature): { degree: number; accidental: number } {
  const info = getKeyInfo(key);
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const exact = info.scale.indexOf(pc);
  if (exact >= 0) {
    return { degree: exact + 1, accidental: 0 };
  }

  // Work in scale-relative semitones for chromatic notes.
  const rel = (pc - info.tonic + 12) % 12;
  const relativeScale = info.scale
    .map((tone) => (tone - info.tonic + 12) % 12)
    .sort((a, b) => a - b);

  // Prefer a sharpened degree when it is one semitone above a scale tone,
  // otherwise treat it as a flattened degree.
  for (let i = 0; i < relativeScale.length; i++) {
    const lower = relativeScale[i];
    const upper = relativeScale[(i + 1) % relativeScale.length];
    const gap = (upper - lower + 12) % 12;
    if ((rel - lower + 12) % 12 === 1 && gap > 1) {
      return { degree: i + 1, accidental: 1 };
    }
  }
  for (let i = 0; i < relativeScale.length; i++) {
    const upper = relativeScale[i];
    if ((upper - rel + 12) % 12 === 1) {
      const prev = (i - 1 + 7) % 7;
      return { degree: prev + 1, accidental: -1 };
    }
  }
  return { degree: 1, accidental: 0 };
}

export function getRange(notes: { midi: number }[]): { low: number; high: number } {
  if (!notes.length) return { low: 60, high: 60 };
  return {
    low: Math.min(...notes.map((n) => n.midi)),
    high: Math.max(...notes.map((n) => n.midi)),
  };
}
