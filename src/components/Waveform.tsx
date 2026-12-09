import { useEffect, useRef } from 'react';
import type { PitchPoint } from '../types';

interface WaveformProps {
  mode: 'idle' | 'live' | 'ready' | 'analyzing';
  analyser?: AnalyserNode | null;
  waveform?: number[];
  pitchTrack?: PitchPoint[];
  duration?: number;
  progress?: number;
  className?: string;
}

export function Waveform({
  mode,
  analyser,
  waveform,
  pitchTrack,
  duration,
  progress = 0,
  className = '',
}: WaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<number>(0);
  const sizeRef = useRef({ width: 0, height: 0, dpr: 1 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = parent.clientWidth;
      const height = parent.clientHeight;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      sizeRef.current = { width, height, dpr };
      drawStatic();
    };

    const drawStatic = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const { width, height, dpr } = sizeRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const mid = height / 2;
      const accent = '#d05a3f';
      const line = 'rgba(235, 230, 218, 0.2)';

      // Zero line and ticks give the waveform a sense of tempo.
      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(width, mid);
      ctx.stroke();
      for (let i = 1; i < 12; i++) {
        const x = (width / 12) * i;
        ctx.beginPath();
        ctx.moveTo(x, mid - 4);
        ctx.lineTo(x, mid + 4);
        ctx.strokeStyle = 'rgba(235, 230, 218, 0.12)';
        ctx.stroke();
      }

      if (mode === 'idle') {
        const gradient = ctx.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, 'rgba(234, 228, 214, 0.08)');
        gradient.addColorStop(0.5, 'rgba(234, 228, 214, 0.4)');
        gradient.addColorStop(1, 'rgba(234, 228, 214, 0.08)');
        ctx.strokeStyle = gradient;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let x = 0; x <= width; x += 2) {
          const wave =
            Math.sin(x * 0.045) * 0.26 +
            Math.sin(x * 0.017 + 1.4) * 0.17 +
            Math.sin(x * 0.083 + 0.3) * 0.07;
          const y = mid + wave * Math.min(34, height * 0.32);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.fillStyle = 'rgba(234, 228, 214, 0.34)';
        ctx.font = '10px "Avenir Next", "PingFang SC", sans-serif';
        ctx.fillText('等待一段歌声', 10, height - 12);
        return;
      }

      if ((mode === 'ready' || mode === 'analyzing') && waveform?.length) {
        const bars = waveform;
        const count = Math.max(48, Math.floor(width / 3.2));
        const step = bars.length / count;
        const gap = 1;
        const barWidth = Math.max(1, width / count - gap);
        for (let i = 0; i < count; i++) {
          const from = Math.floor(i * step);
          const to = Math.max(from + 1, Math.floor((i + 1) * step));
          let value = 0;
          for (let j = from; j < Math.min(bars.length, to); j++) value = Math.max(value, bars[j]);
          const x = (i / count) * width;
          const amplitude = Math.max(0.025, Math.pow(value, 0.72));
          const barHeight = amplitude * height * 0.46;
          const played = i / count <= progress;
          ctx.fillStyle = played ? 'rgba(208, 90, 63, 0.82)' : 'rgba(236, 230, 217, 0.22)';
          const y = mid - barHeight;
          const radius = Math.min(barWidth / 2, 1.2);
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight * 2, radius);
          ctx.fill();
        }

        if (pitchTrack?.length && duration) {
          const valid = pitchTrack.filter((point) => Number.isFinite(point.midi));
          if (valid.length) {
            const min = Math.min(...valid.map((point) => point.midi)) - 1;
            const max = Math.max(...valid.map((point) => point.midi)) + 1;
            const span = Math.max(4, max - min);
            ctx.strokeStyle = 'rgba(174, 207, 181, 0.98)';
            ctx.lineWidth = 1.8;
            ctx.shadowColor = 'rgba(150, 188, 158, 0.55)';
            ctx.shadowBlur = 5;
            ctx.beginPath();
            valid.forEach((point, index) => {
              const x = (point.time / duration) * width;
              const y = height * 0.18 + ((max - point.midi) / span) * height * 0.38;
              if (index === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            });
            ctx.stroke();
            ctx.shadowBlur = 0;
            ctx.shadowColor = 'transparent';
          }
        }

        if (progress > 0) {
          const x = progress * width;
          ctx.strokeStyle = 'rgba(255, 250, 240, 0.82)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, 8);
          ctx.lineTo(x, height - 8);
          ctx.stroke();
          ctx.fillStyle = accent;
          ctx.beginPath();
          ctx.arc(x, 8, 2.4, 0, Math.PI * 2);
          ctx.fill();
        }

        const total = duration ?? 0;
        const start = progress * total;
        ctx.fillStyle = 'rgba(236, 230, 217, 0.6)';
        ctx.font = '10px "Avenir Next", "PingFang SC", sans-serif';
        ctx.fillText(formatTime(start), 10, height - 10);
        const endLabel = formatTime(total);
        ctx.fillStyle = 'rgba(236, 230, 217, 0.35)';
        ctx.fillText(endLabel, width - ctx.measureText(endLabel).width - 10, height - 10);
      }
    };

    const updateLive = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx || !analyser) return;
      const { width, height, dpr } = sizeRef.current;
      const data = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const mid = height / 2;
      ctx.strokeStyle = 'rgba(236, 230, 217, 0.1)';
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(width, mid);
      ctx.stroke();

      ctx.strokeStyle = '#e9dfc9';
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      const step = Math.max(1, Math.floor(data.length / width));
      for (let i = 0, x = 0; i < data.length; i += step, x += 1) {
        const y = mid + data[i] * height * 0.43;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      const gradient = ctx.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, 'rgba(208, 90, 63, 0)');
      gradient.addColorStop(0.5, 'rgba(208, 90, 63, 0.12)');
      gradient.addColorStop(1, 'rgba(208, 90, 63, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = '#d05a3f';
      ctx.beginPath();
      ctx.arc(width - 12, 12, 3.2, 0, Math.PI * 2);
      ctx.fill();
      frameRef.current = requestAnimationFrame(updateLive);
    };

    resize();
    const observer = new ResizeObserver(drawStatic);
    observer.observe(parent);
    if (mode === 'live' && analyser) {
      cancelAnimationFrame(frameRef.current);
      updateLive();
    }

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frameRef.current);
    };
  }, [mode, analyser, waveform, pitchTrack, duration, progress]);

  return (
    <div className={`waveform ${className}`}>
      <canvas ref={canvasRef} aria-label="人声波形" />
    </div>
  );
}

function formatTime(value: number): string {
  if (!Number.isFinite(value)) return '0:00';
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
