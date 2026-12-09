export interface PitchFrame {
  frequency: number;
  clarity: number;
  rms: number;
}

/**
 * YIN pitch detector for a monophonic vocal frame.
 * Returns 0 Hz when the frame has no confident periodicity.
 */
export function detectPitch(
  frame: Float32Array,
  sampleRate: number,
  minFreq = 70,
  maxFreq = 1200,
): PitchFrame {
  const n = frame.length;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += frame[i] * frame[i];
  const rms = Math.sqrt(energy / Math.max(1, n));
  if (rms < 1e-5) return { frequency: 0, clarity: 0, rms };

  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag + 2) return { frequency: 0, clarity: 0, rms };

  const windowSize = n - maxLag;
  const diff = new Float32Array(maxLag + 1);
  for (let tau = minLag; tau <= maxLag; tau++) {
    let sum = 0;
    for (let i = 0; i < windowSize; i++) {
      const delta = frame[i] - frame[i + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference (YIN).
  const cmnd = new Float32Array(maxLag + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += diff[tau] || 0;
    cmnd[tau] = running > 1e-12 ? (diff[tau] * tau) / running : 1;
  }

  let tauEstimate = -1;
  const threshold = 0.18;
  for (let tau = minLag; tau < maxLag; tau++) {
    if (cmnd[tau] < threshold && cmnd[tau] <= cmnd[tau + 1]) {
      tauEstimate = tau;
      break;
    }
  }
  if (tauEstimate < 0) {
    let bestValue = 0.32;
    for (let tau = minLag; tau < maxLag; tau++) {
      if (cmnd[tau] < bestValue) {
        bestValue = cmnd[tau];
        tauEstimate = tau;
      }
    }
  }
  if (tauEstimate < 0) return { frequency: 0, clarity: 0, rms };

  // Parabolic interpolation around the chosen lag for sub-sample accuracy.
  let refined = tauEstimate;
  if (tauEstimate > minLag && tauEstimate < maxLag) {
    const s0 = cmnd[tauEstimate - 1];
    const s1 = cmnd[tauEstimate];
    const s2 = cmnd[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s0 - s2);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) < 1) refined = tauEstimate + shift;
    }
  }

  const clarity = Math.max(0, Math.min(1, 1 - cmnd[tauEstimate]));
  const frequency = sampleRate / refined;
  if (!Number.isFinite(frequency) || frequency < minFreq * 0.9 || frequency > maxFreq * 1.1) {
    return { frequency: 0, clarity, rms };
  }
  return { frequency, clarity, rms };
}

export function rmsOf(frame: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / Math.max(1, frame.length));
}

export function median(values: ArrayLike<number>): number {
  const arr = Array.from(values).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return NaN;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

export function percentile(values: ArrayLike<number>, q: number): number {
  const arr = Array.from(values).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return 0;
  const index = Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * q)));
  return arr[index];
}

export function medianFilterTrack(track: Float32Array, radius = 2): Float32Array {
  const out = new Float32Array(track.length);
  const scratch: number[] = [];
  for (let i = 0; i < track.length; i++) {
    scratch.length = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(track.length - 1, i + radius); j++) {
      if (Number.isFinite(track[j])) scratch.push(track[j]);
    }
    out[i] = scratch.length ? median(scratch) : NaN;
  }
  return out;
}
