import type { AnalysisPayload, DetectedNote, PitchPoint } from '../types';
import { detectPitch, median, medianFilterTrack, percentile } from './pitch';
import { detectKey, frequencyToMidi } from './theory';

const TARGET_RATE = 22050;
const FRAME_SIZE = 1024;
const HOP = 256;

interface FrameAnalysis {
  times: Float32Array;
  midi: Float32Array;
  clarity: Float32Array;
  rms: Float32Array;
  voiced: Uint8Array;
  onset: Float32Array;
  frameRate: number;
}

type Progress = (stage: string, value: number) => void;

const yieldToWorker = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (Math.abs(fromRate - toRate) < 0.5) return input;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const position = i * ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = input[Math.min(input.length - 1, index)];
    const b = input[Math.min(input.length - 1, index + 1)];
    output[i] = a + (b - a) * fraction;
  }
  return output;
}

function smoothEnvelope(values: Float32Array, radius: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(values.length - 1, i + radius); j++) {
      sum += values[j];
      count++;
    }
    out[i] = sum / Math.max(1, count);
  }
  return out;
}

function analyzeFrames(samples: Float32Array, sampleRate: number): FrameAnalysis {
  const frameCount = Math.max(0, Math.floor((samples.length - FRAME_SIZE) / HOP) + 1);
  const times = new Float32Array(frameCount);
  const midi = new Float32Array(frameCount);
  const clarity = new Float32Array(frameCount);
  const rms = new Float32Array(frameCount);
  const voiced = new Uint8Array(frameCount);
  const onset = new Float32Array(frameCount);
  midi.fill(NaN);
  const hopSec = HOP / sampleRate;

  for (let f = 0; f < frameCount; f++) {
    const offset = f * HOP;
    const frame = samples.subarray(offset, offset + FRAME_SIZE);
    times[f] = (offset + FRAME_SIZE / 2) / sampleRate;
    const pitch = detectPitch(frame, sampleRate);
    rms[f] = pitch.rms;
    clarity[f] = pitch.clarity;
    midi[f] = pitch.frequency > 0 ? frequencyToMidi(pitch.frequency) : NaN;
  }

  const peak = percentile(rms, 0.98);
  const noise = percentile(rms, 0.18);
  const gate = Math.max(1e-5, noise * 1.9, peak * 0.035);

  for (let f = 0; f < frameCount; f++) {
    voiced[f] = Number.isFinite(midi[f]) && clarity[f] >= 0.46 && rms[f] > gate ? 1 : 0;
  }

  // Bridge tiny dropouts, then remove one-frame flickers.
  for (let f = 1; f < frameCount - 1; f++) {
    if (!voiced[f] && voiced[f - 1] && voiced[f + 1]) voiced[f] = 1;
  }
  for (let f = 1; f < frameCount - 1; f++) {
    if (voiced[f] && !voiced[f - 1] && !voiced[f + 1]) voiced[f] = 0;
  }

  // Positive log-energy flux makes a compact, reliable onset envelope for voice.
  const logEnergy = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) logEnergy[f] = Math.log10(rms[f] + 1e-7);
  for (let f = 1; f < frameCount; f++) {
    onset[f] = Math.max(0, logEnergy[f] - logEnergy[f - 1]);
  }
  let onsetSmoothed = smoothEnvelope(onset, 1);
  const onsetPeak = percentile(onsetSmoothed, 0.97) || 1;
  for (let f = 0; f < frameCount; f++) onsetSmoothed[f] /= onsetPeak;

  // Subtract a slow local baseline so the envelope measures attacks, not loudness.
  const baseline = smoothEnvelope(onsetSmoothed, 12);
  for (let f = 0; f < frameCount; f++) onset[f] = Math.max(0, onsetSmoothed[f] - baseline[f] * 0.6);

  return { times, midi, clarity, rms, voiced, onset, frameRate: sampleRate / HOP };
}

function findOnsetPeaks(frames: FrameAnalysis): Array<{ time: number; strength: number }> {
  const env = frames.onset;
  const values = Array.from(env);
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
  const variance =
    values.reduce((acc, value) => acc + (value - mean) * (value - mean), 0) / Math.max(1, values.length);
  const std = Math.sqrt(variance);
  const threshold = Math.max(0.1, mean + std * 0.55);
  const peaks: Array<{ time: number; strength: number }> = [];
  let lastIndex = -10;
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < threshold || env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    if (i - lastIndex < 4) {
      if (peaks.length && env[i] > peaks[peaks.length - 1].strength) {
        peaks[peaks.length - 1] = { time: frames.times[i], strength: env[i] };
        lastIndex = i;
      }
      continue;
    }
    peaks.push({ time: frames.times[i], strength: env[i] });
    lastIndex = i;
  }
  return peaks;
}

function segmentNotes(frames: FrameAnalysis, onsetPeaks: Array<{ time: number; strength: number }>): DetectedNote[] {
  const { voiced, midi, clarity, times } = frames;
  const smooth = medianFilterTrack(midi, 2);
  const hopSec = 1 / frames.frameRate;
  const regions: Array<[number, number]> = [];
  let regionStart = -1;
  let regionLast = -1;

  for (let i = 0; i < voiced.length; i++) {
    if (voiced[i]) {
      if (regionStart < 0) regionStart = i;
      regionLast = i;
    } else if (regionStart >= 0 && i - regionLast > 2) {
      regions.push([regionStart, regionLast]);
      regionStart = -1;
    }
  }
  if (regionStart >= 0) regions.push([regionStart, regionLast]);

  const notes: DetectedNote[] = [];

  for (const [start, end] of regions) {
    if (end - start < 2) continue;
    let segStart = start;
    let center = median(Array.from(smooth.subarray(start, Math.min(end + 1, start + 5))).filter(Number.isFinite));
    if (!Number.isFinite(center)) continue;
    let deviationRun = 0;
    let deviationStart = -1;

    const pushSegment = (from: number, to: number) => {
      if (to - from < 1) return;
      const pitches: number[] = [];
      const confidences: number[] = [];
      for (let k = from; k <= to; k++) {
        if (Number.isFinite(midi[k])) pitches.push(midi[k]);
        if (Number.isFinite(clarity[k])) confidences.push(clarity[k]);
      }
      if (pitches.length < 2) return;
      const centerPitch = median(pitches);
      if (!Number.isFinite(centerPitch)) return;
      const rounded = Math.round(centerPitch);
      const duration = (to - from + 1) * hopSec;
      if (duration < 0.055) return;
      let strength = 0;
      for (let k = Math.max(0, from - 1); k <= Math.min(frames.onset.length - 1, from + 1); k++) {
        strength = Math.max(strength, frames.onset[k]);
      }
      notes.push({
        startSec: Math.max(0, times[from] - hopSec / 2),
        endSec: times[to] + hopSec / 2,
        midi: rounded,
        cents: Math.max(-50, Math.min(50, (centerPitch - rounded) * 100)),
        confidence: median(confidences),
        onsetStrength: strength,
      });
    };

    for (let i = start + 1; i <= end; i++) {
      if (!Number.isFinite(smooth[i])) continue;
      if (Math.abs(smooth[i] - center) > 0.82) {
        if (deviationRun === 0) deviationStart = i;
        deviationRun++;
        if (deviationRun >= 2) {
          const boundary = Math.max(segStart + 1, deviationStart - 1);
          pushSegment(segStart, boundary - 1);
          segStart = boundary;
          center = median(
            Array.from(smooth.subarray(segStart, Math.min(end + 1, segStart + 5))).filter(Number.isFinite),
          );
          if (!Number.isFinite(center)) break;
          deviationRun = 0;
          deviationStart = -1;
        }
      } else {
        deviationRun = 0;
        deviationStart = -1;
      }
    }
    pushSegment(segStart, end);
  }

  notes.sort((a, b) => a.startSec - b.startSec);

  // Merge repeated pitch fragments that belong to one sustained note.
  const merged: DetectedNote[] = [];
  for (const note of notes) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.midi === note.midi &&
      note.startSec - previous.endSec < 0.07 &&
      note.onsetStrength < 0.44
    ) {
      previous.endSec = note.endSec;
      previous.confidence = Math.max(previous.confidence, note.confidence);
      previous.cents = (previous.cents + note.cents) / 2;
      previous.onsetStrength = Math.max(previous.onsetStrength, note.onsetStrength);
      continue;
    }
    merged.push({ ...note });
  }

  // Strong internal attacks on a held pitch correspond to repeated syllables.
  const split: DetectedNote[] = [];
  for (const note of merged) {
    const duration = note.endSec - note.startSec;
    if (duration < 0.24) {
      split.push(note);
      continue;
    }
    const internal = onsetPeaks
      .filter(
        (peak) =>
          peak.time > note.startSec + 0.09 &&
          peak.time < note.endSec - 0.08 &&
          peak.strength > 0.4,
      )
      .sort((a, b) => b.strength - a.strength)[0];
    if (!internal) {
      split.push(note);
      continue;
    }
    const cut = internal.time;
    const firstDuration = cut - note.startSec;
    const secondDuration = note.endSec - cut;
    if (firstDuration < 0.07 || secondDuration < 0.07) {
      split.push(note);
      continue;
    }
    split.push(
      { ...note, endSec: cut, onsetStrength: note.onsetStrength },
      {
        ...note,
        startSec: cut,
        onsetStrength: internal.strength,
      },
    );
  }

  const cleaned = split
    .filter((note) => note.endSec - note.startSec >= 0.06)
    .filter((note) => note.midi >= 36 && note.midi <= 96)
    .slice(0, 500);

  // Close tiny gaps between adjacent syllables. A 150 ms hole is almost always
  // the consonant between two sung notes, not a written rest.
  for (let i = 0; i < cleaned.length - 1; i++) {
    const note = cleaned[i];
    const next = cleaned[i + 1];
    const gap = next.startSec - note.endSec;
    if (gap > 0 && gap < 0.18) {
      note.endSec = Math.max(note.startSec + 0.06, next.startSec - 0.006);
    }
  }

  return cleaned;
}

function estimateTempo(
  frames: FrameAnalysis,
  notes: DetectedNote[],
): { bpm: number; confidence: number } {
  const env = frames.onset;
  const n = env.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += env[i];
  mean /= Math.max(1, n);
  const centered = new Float32Array(n);
  for (let i = 0; i < n; i++) centered[i] = env[i] - mean;

  let acf0 = 0;
  for (let i = 0; i < n; i++) acf0 += centered[i] * centered[i];
  if (acf0 < 1e-9) return { bpm: 100, confidence: 0.2 };

  const maxLag = Math.min(n - 2, Math.ceil((frames.frameRate * 60) / 55));
  const acf = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < n - lag; i++) sum += centered[i] * centered[i + lag];
    acf[lag] = sum / ((n - lag) * (acf0 / n));
  }

  const sample = (lag: number) => {
    const index = Math.floor(lag);
    const fraction = lag - index;
    if (index < 0 || index >= maxLag) return 0;
    return acf[index] + (acf[Math.min(maxLag, index + 1)] - acf[index]) * fraction;
  };

  let best = { bpm: 100, score: -Infinity };
  const scores: number[] = [];
  for (let bpm = 56; bpm <= 184; bpm += 0.5) {
    const lag = (frames.frameRate * 60) / bpm;
    if (lag < 2) continue;
    const harmonic =
      sample(lag) + 0.58 * sample(lag * 2) + 0.3 * sample(lag * 3) + 0.16 * sample(lag * 4);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 102) / 0.42, 2));
    const score = harmonic + prior * 0.18;
    scores.push(score);
    if (score > best.score) best = { bpm, score };
  }

  // Note inter-onset consistency nudges the choice toward a musical tactus.
  if (notes.length >= 3) {
    const starts = notes.map((n) => n.startSec);
    const intervals: number[] = [];
    for (let i = 1; i < starts.length; i++) {
      const interval = starts[i] - starts[i - 1];
      if (interval > 0.12 && interval < 2.2) intervals.push(interval);
    }
    let alignment = 0;
    for (const bpm of [best.bpm * 0.5, best.bpm, best.bpm * 2]) {
      if (bpm < 56 || bpm > 184) continue;
      const beat = 60 / bpm;
      let error = 0;
      for (const interval of intervals) {
        const units = interval / beat;
        error += Math.abs(units - Math.round(units * 4) / 4);
      }
      const normalized = 1 - Math.min(1, error / Math.max(1, intervals.length));
      alignment = Math.max(alignment, normalized);
    }
    best.score += alignment * 0.04;
  }

  const valid = scores.filter(Number.isFinite).sort((a, b) => a - b);
  const medianScore = valid[Math.floor(valid.length / 2)] || 0;
  const confidence = Math.max(0.22, Math.min(0.96, 0.55 + (best.score - medianScore) * 1.4));

  // Fold implausible tempo octaves back into a singable range. In a vocal
  // transcription a 168 BPM reading is almost always the eighth-note pulse of
  // an 84 BPM song; the slower tactus is the more useful notation.
  let bpm = best.bpm;
  while (bpm < 62) bpm *= 2;
  while (bpm > 148) bpm /= 2;
  bpm = Math.round(bpm);
  return { bpm, confidence };
}

function makeWaveform(samples: Float32Array, bins = 960): number[] {
  const output: number[] = [];
  const size = Math.max(1, Math.floor(samples.length / bins));
  for (let b = 0; b < bins; b++) {
    let peak = 0;
    const start = b * size;
    const end = Math.min(samples.length, start + size);
    for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
    output.push(peak);
  }
  const max = Math.max(...output, 1e-6);
  return output.map((value) => value / max);
}

function makePitchTrack(frames: FrameAnalysis, maxPoints = 900): PitchPoint[] {
  const step = Math.max(1, Math.floor(frames.times.length / maxPoints));
  const points: PitchPoint[] = [];
  for (let i = 0; i < frames.times.length; i += step) {
    if (!frames.voiced[i] || !Number.isFinite(frames.midi[i])) continue;
    points.push({
      time: frames.times[i],
      midi: frames.midi[i],
      clarity: frames.clarity[i],
    });
  }
  return points;
}

export async function analyzeAudio(
  input: Float32Array,
  inputRate: number,
  onProgress: Progress = () => undefined,
): Promise<AnalysisPayload> {
  if (!input.length) throw new Error('音频为空，请重新录制。');
  if (input.length < inputRate * 0.35) throw new Error('录音太短，请至少演唱 1 秒。');
  if (inputRate < 8000) throw new Error('当前音频采样率过低，无法可靠识别音高。');

  onProgress('正在准备音频', 0.04);
  const sampleRate = Math.min(TARGET_RATE, inputRate);
  const samples = resampleLinear(input, inputRate, sampleRate);
  await yieldToWorker();

  onProgress('正在逐帧读取音高', 0.1);
  const frameCount = Math.max(0, Math.floor((samples.length - FRAME_SIZE) / HOP) + 1);
  if (frameCount < 4) throw new Error('录音太短，请重新录制。');

  // Incremental wrapper so progress can reach the UI on long takes.
  const analysis = analyzeFrames(samples, sampleRate);
  onProgress('正在辨认旋律线', 0.62);
  await yieldToWorker();

  const onsetPeaks = findOnsetPeaks(analysis);
  let notes = segmentNotes(analysis, onsetPeaks);
  onProgress('正在整理节拍', 0.76);
  await yieldToWorker();

  if (!notes.length) {
    throw new Error('没有检测到稳定的歌声。请靠近麦克风、在安静环境中重新演唱，或上传更清晰的人声。');
  }

  const tempo = estimateTempo(analysis, notes);
  onProgress('正在判断调性', 0.88);
  await yieldToWorker();

  const keyResult = detectKey(notes);
  const voicedFrames = analysis.voiced.reduce((sum, value) => sum + value, 0);
  const voicedSec = voicedFrames / analysis.frameRate;
  const clarityValues = Array.from(analysis.clarity).filter((value) => value > 0);
  const peak = percentile(analysis.rms, 0.98);
  const noise = percentile(analysis.rms, 0.18);
  const warnings: string[] = [];

  if (voicedSec < 0.9) warnings.push('有效歌声较短，谱面可能只包含少量音符。');
  if (tempo.confidence < 0.45) warnings.push('这段演唱的节拍比较自由，已按接近的拍速记谱，可在右侧调整 BPM。');
  if (keyResult.confidence < 0.5) warnings.push('调性判断不够明确，可在右侧手动选择更适合的调。');
  if (notes.length > 180) warnings.push('识别到的音符较多，已保留最主要的旋律。');
  if (peak > 0.99) warnings.push('录音音量接近削波，可能会影响音高判断。');

  // Keep the note list tidy after analysis.
  notes = notes
    .sort((a, b) => a.startSec - b.startSec)
    .map((note, index, all) => {
      const next = all[index + 1];
      if (next && next.startSec < note.endSec) {
        return { ...note, endSec: Math.max(note.startSec + 0.05, next.startSec - 0.006) };
      }
      return note;
    });

  onProgress('正在排版乐谱', 0.96);
  await yieldToWorker();

  return {
    notes,
    bpm: tempo.bpm,
    bpmConfidence: tempo.confidence,
    key: keyResult.key,
    keyConfidence: keyResult.confidence,
    durationSec: samples.length / sampleRate,
    voicedSec,
    waveform: makeWaveform(samples),
    pitchTrack: makePitchTrack(analysis),
    onsets: onsetPeaks.map((peakItem) => peakItem.time),
    frameRate: analysis.frameRate,
    stats: {
      frameCount,
      voicedFrames,
      medianClarity: median(clarityValues),
      peakDb: 20 * Math.log10(peak + 1e-8),
      noiseDb: 20 * Math.log10(noise + 1e-8),
    },
    warnings,
  };
}
