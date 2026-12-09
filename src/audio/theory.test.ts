import { describe, expect, it } from 'vitest';
import { getKeyInfo, jianpuDegree, spellMidi } from './theory';

describe('key-aware jianpu spelling', () => {
  it('maps scale degrees in non-C keys', () => {
    const g = { tonic: 7, mode: 'major' as const };
    expect(jianpuDegree(60, g)).toEqual({ degree: 4, accidental: 0 });
    expect(jianpuDegree(62, g)).toEqual({ degree: 5, accidental: 0 });
    expect(jianpuDegree(64, g)).toEqual({ degree: 6, accidental: 0 });
    expect(jianpuDegree(67, g)).toEqual({ degree: 1, accidental: 0 });
    expect(jianpuDegree(69, g)).toEqual({ degree: 2, accidental: 0 });
    expect(jianpuDegree(66, g)).toEqual({ degree: 7, accidental: 0 });
  });

  it('handles chromatic degrees in a key', () => {
    const g = { tonic: 7, mode: 'major' as const };
    expect(jianpuDegree(61, g)).toEqual({ degree: 4, accidental: 1 });
    expect(jianpuDegree(65, g)).toEqual({ degree: 6, accidental: 1 });
    expect(jianpuDegree(68, g)).toEqual({ degree: 1, accidental: 1 });
  });

  it('spells notes with the key signature letter', () => {
    const bb = { tonic: 10, mode: 'major' as const };
    expect(spellMidi(60, bb).key).toBe('c/4');
    expect(spellMidi(62, bb).key).toBe('d/4');
    expect(spellMidi(63, bb).key).toBe('e/4');
    expect(getKeyInfo(bb).sharps).toBe(-2);
  });
});
