import type {
  AnalysisPayload,
  DetectedNote,
  KeySignature,
  ScoreData,
  ScoreNote,
  TimeSignature,
} from '../types';
import { getRange } from './theory';

export interface BuildScoreOptions {
  title?: string;
  subtitle?: string;
  bpm?: number;
  timeSignature?: TimeSignature;
  key?: KeySignature;
  quantize?: number; // grid in quarter-note beats, default 0.25
}

export function measureBeats(time: TimeSignature): number {
  return (time.beats * 4) / time.beatUnit;
}

const GRID = 0.25;

function alignToGrid(value: number): number {
  return Math.round(value / GRID) * GRID;
}

function quantizeNotes(
  raw: DetectedNote[],
  bpm: number,
  grid = GRID,
): Array<{ midi: number; start: number; duration: number; confidence: number; cents: number; sourceIndex: number }> {
  const beatSec = 60 / bpm;
  const origin = raw[0]?.startSec ?? 0;
  const result: Array<{
    midi: number;
    start: number;
    duration: number;
    confidence: number;
    cents: number;
    sourceIndex: number;
  }> = [];

  const round = (value: number) => Math.round(value / grid) * grid;

  for (let index = 0; index < raw.length; index++) {
    const note = raw[index];
    let start = round((note.startSec - origin) / beatSec);
    let end = round((note.endSec - origin) / beatSec);
    if (start < 0) start = 0;
    if (end <= start) end = start + grid;
    if (end - start < grid) end = start + grid;

    const previous = result[result.length - 1];
    if (previous) {
      const previousEnd = previous.start + previous.duration;
      if (start < previousEnd) {
        if (start >= previous.start + grid) {
          previous.duration = start - previous.start;
        } else {
          start = previousEnd;
        }
      }
      if (start < previousEnd && start >= previous.start + grid) {
        previous.duration = start - previous.start;
      }
    }

    result.push({
      midi: note.midi,
      start,
      duration: Math.max(grid, end - start),
      confidence: note.confidence,
      cents: note.cents,
      sourceIndex: index,
    });
  }

  return result;
}

function splitAtMeasures(
  notes: ReturnType<typeof quantizeNotes>,
  length: number,
): { notes: ScoreNote[]; totalBeats: number } {
  const output: ScoreNote[] = [];
  let totalBeats = 0;
  let id = 0;

  for (const note of notes) {
    let cursor = note.start;
    let end = note.start + note.duration;
    let part = 0;
    while (cursor < end - 1e-6) {
      const measure = Math.floor(cursor / length + 1e-7);
      const measureEnd = (measure + 1) * length;
      const segmentEnd = Math.min(end, measureEnd);
      const duration = segmentEnd - cursor;
      if (duration > 1e-6) {
        output.push({
          id: `n${id++}`,
          midi: note.midi,
          start: Number(cursor.toFixed(4)),
          duration: Number(duration.toFixed(4)),
          confidence: note.confidence,
          cents: note.cents,
          measure,
          startInMeasure: Number((cursor - measure * length).toFixed(4)),
          tieFromPrev: part > 0,
          tieToNext: segmentEnd < end - 1e-6,
          sourceIndex: note.sourceIndex,
        });
        totalBeats = Math.max(totalBeats, segmentEnd);
      }
      cursor = segmentEnd;
      part++;
      if (part > 80) break;
    }
  }

  return { notes: output, totalBeats };
}

export function buildScore(analysis: AnalysisPayload, options: BuildScoreOptions = {}): ScoreData {
  if (!analysis.notes.length) throw new Error('没有可排版的音符。');
  const bpm = Math.max(40, Math.min(240, options.bpm ?? analysis.bpm));
  const timeSignature = options.timeSignature ?? { beats: 4, beatUnit: 4 };
  const key = options.key ?? analysis.key;
  const length = measureBeats(timeSignature);
  const quantized = quantizeNotes(analysis.notes, bpm);

  // A sung phrase usually ends with a little release that the analyser reads as
  // a fractional trailing rest. If we are within half a beat of the barline,
  // let the final note ring to the end of the measure instead.
  const last = quantized[quantized.length - 1];
  if (last) {
    const end = last.start + last.duration;
    const nextBar = Math.ceil(end / length) * length;
    if (nextBar - end > 0 && nextBar - end <= 0.5) {
      last.duration += nextBar - end;
    }
  }

  const { notes, totalBeats } = splitAtMeasures(quantized, length);
  const measureCount = Math.max(1, Math.ceil((totalBeats - 1e-6) / length));
  const range = getRange(notes);

  return {
    title: options.title?.trim() || '未命名旋律',
    subtitle: options.subtitle?.trim() || '人声旋律 · 自动听写',
    bpm,
    timeSignature,
    key,
    notes,
    totalBeats,
    measureCount,
    range,
    durationSec: analysis.durationSec,
    analysis,
  };
}

export interface RenderEvent {
  id: string;
  kind: 'note' | 'rest';
  midi: number;
  start: number;
  duration: number;
  measure: number;
  tieFromPrev: boolean;
  tieToNext: boolean;
  sourceId?: string;
  confidence?: number;
}

const NOTE_VALUES = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25];
const REST_VALUES = [4, 2, 1, 0.5, 0.25];

export function decomposeDuration(duration: number, isRest = false): number[] {
  const values = isRest ? REST_VALUES : NOTE_VALUES;
  const parts: number[] = [];
  let remaining = Math.round(duration / GRID) * GRID;
  let guard = 0;
  while (remaining > 1e-6 && guard++ < 40) {
    const value = values.find((candidate) => candidate <= remaining + 1e-6) ?? 0.25;
    parts.push(value);
    remaining = Math.round((remaining - value) / GRID) * GRID;
  }
  if (!parts.length) parts.push(GRID);
  return parts;
}

export function durationToVex(value: number): string {
  if (Math.abs(value - 4) < 1e-6) return 'w';
  if (Math.abs(value - 3) < 1e-6) return 'hd';
  if (Math.abs(value - 2) < 1e-6) return 'h';
  if (Math.abs(value - 1.5) < 1e-6) return 'qd';
  if (Math.abs(value - 1) < 1e-6) return 'q';
  if (Math.abs(value - 0.75) < 1e-6) return '8d';
  if (Math.abs(value - 0.5) < 1e-6) return '8';
  return '16';
}

export function buildRenderMeasures(score: ScoreData): RenderEvent[][] {
  const length = measureBeats(score.timeSignature);
  const measures: RenderEvent[][] = Array.from({ length: score.measureCount }, () => []);
  let sequence = 0;

  for (const note of score.notes) {
    const parts = decomposeDuration(note.duration, false);
    let cursor = note.startInMeasure;
    for (let i = 0; i < parts.length; i++) {
      const duration = parts[i];
      measures[note.measure].push({
        id: `e${sequence++}`,
        kind: 'note',
        midi: note.midi,
        start: Number(cursor.toFixed(4)),
        duration,
        measure: note.measure,
        tieFromPrev: i > 0 || note.tieFromPrev,
        tieToNext: i < parts.length - 1 || note.tieToNext,
        sourceId: note.id,
        confidence: note.confidence,
      });
      cursor += duration;
    }
  }

  for (let m = 0; m < measures.length; m++) {
    const events = measures[m].sort((a, b) => a.start - b.start);
    const filled: RenderEvent[] = [];
    let cursor = 0;
    for (const event of events) {
      if (event.start > cursor + 1e-6) {
        const rests = decomposeDuration(event.start - cursor, true);
        let restCursor = cursor;
        for (const duration of rests) {
          filled.push({
            id: `r${sequence++}`,
            kind: 'rest',
            midi: 60,
            start: Number(restCursor.toFixed(4)),
            duration,
            measure: m,
            tieFromPrev: false,
            tieToNext: false,
          });
          restCursor += duration;
        }
      }
      filled.push(event);
      cursor = Math.max(cursor, event.start + event.duration);
    }
    if (cursor < length - 1e-6) {
      const rests = decomposeDuration(length - cursor, true);
      let restCursor = cursor;
      for (const duration of rests) {
        filled.push({
          id: `r${sequence++}`,
          kind: 'rest',
          midi: 60,
          start: Number(restCursor.toFixed(4)),
          duration,
          measure: m,
          tieFromPrev: false,
          tieToNext: false,
        });
        restCursor += duration;
      }
    }
    measures[m] = filled.sort((a, b) => a.start - b.start);
  }

  return measures;
}

export function scoreDurationBeats(score: ScoreData): number {
  return score.measureCount * measureBeats(score.timeSignature);
}
