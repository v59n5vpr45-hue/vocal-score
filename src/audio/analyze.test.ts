import { describe, expect, it } from 'vitest';
import { createDemoTrack } from './demo';
import { analyzeAudio } from './analyze';
import { buildScore, buildRenderMeasures } from './score';

describe('demo analysis', () => {
  it('transcribes the synthesized vocal line', async () => {
    const demo = createDemoTrack(44100);
    const analysis = await analyzeAudio(demo.samples, demo.sampleRate);
    console.log('BPM', analysis.bpm, 'confidence', analysis.bpmConfidence);
    console.log('key', analysis.key, analysis.keyConfidence);
    console.log(
      'notes',
      analysis.notes.map((note) => ({
        start: Number(note.startSec.toFixed(3)),
        end: Number(note.endSec.toFixed(3)),
        midi: note.midi,
        onsets: Number(note.onsetStrength.toFixed(2)),
      })),
    );
    const score = buildScore(analysis, { bpm: analysis.bpm, title: demo.title });
    console.log('measures', score.measureCount, 'beat total', score.totalBeats);
    console.log(
      'render',
      buildRenderMeasures(score).map((measure) =>
        measure.map((event) => `${event.kind === 'rest' ? 'r' : event.midi}:${event.duration}`),
      ),
    );
    expect(analysis.notes.length).toBeGreaterThan(10);
  }, 60000);
});
