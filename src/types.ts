export type KeyMode = 'major' | 'minor';

export interface KeySignature {
  tonic: number; // pitch class, 0 = C
  mode: KeyMode;
}

export interface TimeSignature {
  beats: number;
  beatUnit: 4 | 8;
}

export interface DetectedNote {
  startSec: number;
  endSec: number;
  midi: number;
  cents: number;
  confidence: number;
  onsetStrength: number;
}

export interface PitchPoint {
  time: number;
  midi: number;
  clarity: number;
}

export interface AnalysisPayload {
  notes: DetectedNote[];
  bpm: number;
  bpmConfidence: number;
  key: KeySignature;
  keyConfidence: number;
  durationSec: number;
  voicedSec: number;
  waveform: number[];
  pitchTrack: PitchPoint[];
  onsets: number[];
  frameRate: number;
  stats: {
    frameCount: number;
    voicedFrames: number;
    medianClarity: number;
    peakDb: number;
    noiseDb: number;
  };
  warnings: string[];
}

export interface ScoreNote {
  id: string;
  midi: number;
  start: number; // in quarter-note beats from the beginning
  duration: number;
  confidence: number;
  cents: number;
  measure: number;
  startInMeasure: number;
  tieFromPrev: boolean;
  tieToNext: boolean;
  sourceIndex: number;
}

export interface ScoreData {
  title: string;
  subtitle: string;
  bpm: number;
  timeSignature: TimeSignature;
  key: KeySignature;
  notes: ScoreNote[];
  totalBeats: number;
  measureCount: number;
  range: { low: number; high: number };
  durationSec: number;
  analysis: AnalysisPayload;
}

export interface RenderOptions {
  showNoteNames: boolean;
  showFingering?: boolean;
  title: string;
  subtitle: string;
  bpm: number;
  timeSignature: TimeSignature;
  key: KeySignature;
  activeNoteId?: string | null;
}
