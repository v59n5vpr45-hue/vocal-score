import type { ScoreData } from '../types';
import { measureBeats } from './score';
import { midiToFrequency } from './theory';

let sharedContext: AudioContext | null = null;

function getContext(): AudioContext {
  if (!sharedContext || sharedContext.state === 'closed') {
    sharedContext = new AudioContext();
  }
  return sharedContext;
}

export interface PlaybackOptions {
  rate?: number;
  metronome?: boolean;
  volume?: number;
  onFrame?: (elapsed: number, duration: number, activeSourceId: string | null) => void;
  onEnd?: () => void;
}

export interface PlaybackHandle {
  stop: () => void;
  duration: number;
}

export async function playScore(score: ScoreData, options: PlaybackOptions = {}): Promise<PlaybackHandle> {
  const context = getContext();
  if (context.state === 'suspended') await context.resume();
  const rate = Math.max(0.4, Math.min(2, options.rate ?? 1));
  const beatSec = (60 / score.bpm) / rate;
  const totalBeats = measureBeats(score.timeSignature) * score.measureCount;
  const duration = totalBeats * beatSec;
  const startAt = context.currentTime + 0.09;
  const master = context.createGain();
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.18;
  master.gain.value = Math.max(0.15, Math.min(1, options.volume ?? 0.72));
  master.connect(compressor).connect(context.destination);

  const oscillators: OscillatorNode[] = [];
  const gains: GainNode[] = [];

  const playTone = (frequency: number, when: number, length: number, level: number, type: OscillatorType) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    oscillator.detune.value = (Math.random() - 0.5) * 4;
    const end = when + Math.max(0.06, length);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), when + 0.018);
    gain.gain.setValueAtTime(Math.max(0.0002, level), Math.max(when + 0.02, end - 0.09));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain).connect(master);
    oscillator.start(when);
    oscillator.stop(end + 0.03);
    oscillators.push(oscillator);
    gains.push(gain);
  };

  for (const note of score.notes) {
    const when = startAt + note.start * beatSec;
    const length = Math.max(0.05, note.duration * beatSec * (note.tieToNext ? 1.01 : 0.94));
    const frequency = midiToFrequency(note.midi);
    playTone(frequency, when, length, 0.19, 'sine');
    playTone(frequency * 2, when, length, 0.035, 'triangle');
  }

  if (options.metronome) {
    const totalBeatsInt = Math.ceil(totalBeats);
    for (let beat = 0; beat < totalBeatsInt; beat++) {
      const when = startAt + beat * beatSec;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const isDownbeat = beat % score.timeSignature.beats === 0;
      oscillator.type = 'sine';
      oscillator.frequency.value = isDownbeat ? 1760 : 1320;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(isDownbeat ? 0.11 : 0.045, when + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);
      oscillator.connect(gain).connect(master);
      oscillator.start(when);
      oscillator.stop(when + 0.07);
      oscillators.push(oscillator);
      gains.push(gain);
    }
  }

  let stopped = false;
  let animationFrame = 0;
  const finish = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(animationFrame);
    options.onFrame?.(duration, duration, null);
    options.onEnd?.();
  };

  const tick = () => {
    if (stopped) return;
    const elapsed = context.currentTime - startAt;
    if (elapsed >= duration) {
      finish();
      return;
    }
    const scoreBeat = Math.max(0, elapsed / beatSec);
    const active = score.notes.find(
      (note) => scoreBeat >= note.start && scoreBeat < note.start + note.duration,
    );
    options.onFrame?.(Math.max(0, elapsed), duration, active?.id ?? null);
    animationFrame = requestAnimationFrame(tick);
  };
  animationFrame = requestAnimationFrame(tick);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(animationFrame);
    const now = context.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(0.0001, now, 0.025);
    for (const oscillator of oscillators) {
      try {
        oscillator.stop(now + 0.06);
      } catch {
        // Already stopped by its own schedule.
      }
    }
    for (const gain of gains) {
      try {
        gain.disconnect();
      } catch {
        // No-op.
      }
    }
    setTimeout(() => {
      try {
        master.disconnect();
      } catch {
        // No-op.
      }
    }, 140);
    options.onFrame?.(0, duration, null);
  };

  return { stop, duration };
}
