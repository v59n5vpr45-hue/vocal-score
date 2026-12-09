import { describe, expect, it } from 'vitest';
import type { ScoreData } from '../types';
import { scoreToMidi } from './export';

function makeScore(): ScoreData {
  return {
    title: 'MIDI test',
    subtitle: '',
    bpm: 120,
    timeSignature: { beats: 4, beatUnit: 4 },
    key: { tonic: 0, mode: 'major' },
    notes: [
      {
        id: 'n1',
        midi: 60,
        start: 0,
        duration: 4,
        confidence: 0.9,
        cents: 0,
        measure: 0,
        startInMeasure: 0,
        tieFromPrev: false,
        tieToNext: false,
        sourceIndex: 0,
      },
      {
        id: 'n2',
        midi: 64,
        start: 4,
        duration: 4,
        confidence: 0.9,
        cents: 0,
        measure: 1,
        startInMeasure: 0,
        tieFromPrev: false,
        tieToNext: false,
        sourceIndex: 1,
      },
    ],
    totalBeats: 8,
    measureCount: 2,
    range: { low: 60, high: 64 },
    durationSec: 4,
    analysis: {} as ScoreData['analysis'],
  };
}

function readVlq(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0;
  let index = offset;
  while (true) {
    const byte = bytes[index++];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, next: index };
  }
}

describe('MIDI export', () => {
  it('writes a structurally valid single-track file with correct timing', async () => {
    const blob = scoreToMidi(makeScore());
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = new TextDecoder().decode(bytes.subarray(0, 4));
    expect(text).toBe('MThd');
    expect(new DataView(bytes.buffer).getUint16(8)).toBe(0);
    expect(new DataView(bytes.buffer).getUint16(10)).toBe(1);
    expect(new DataView(bytes.buffer).getUint16(12)).toBe(480);

    const trackLength = new DataView(bytes.buffer).getUint32(18);
    expect(trackLength).toBe(bytes.length - 22);
    expect(new TextDecoder().decode(bytes.subarray(14, 18))).toBe('MTrk');
    expect(Array.from(bytes.slice(-3))).toEqual([0xff, 0x2f, 0x00]);

    let offset = 22;
    let tick = 0;
    let noteOns = 0;
    while (offset < bytes.length - 3) {
      const delta = readVlq(bytes, offset);
      tick += delta.value;
      offset = delta.next;
      const status = bytes[offset++];
      if (status === 0xff) {
        const type = bytes[offset++];
        const length = readVlq(bytes, offset);
        offset = length.next + length.value;
        if (type === 0x2f) break;
      } else if (status === 0x90 || status === 0x80) {
        if (status === 0x90) noteOns++;
        offset += 2;
      } else {
        throw new Error(`Unexpected MIDI status ${status.toString(16)} at ${offset}`);
      }
    }
    expect(noteOns).toBe(2);
    expect(tick).toBe(3840);
  });
});
