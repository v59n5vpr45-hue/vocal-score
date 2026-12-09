import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalysisPayload } from '../types';
import { detectPitch } from '../audio/pitch';
import { frequencyToMidi, midiToName } from '../audio/theory';
import { createDemoTrack } from '../audio/demo';

export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'analyzing' | 'ready' | 'error';

export interface LivePitch {
  midi: number;
  cents: number;
  frequency: number;
  name: string;
}

export interface AnalysisProgress {
  value: number;
  stage: string;
}

interface SourceMeta {
  name: string;
  blob: Blob | null;
  url: string | null;
  durationSec: number;
}

const MAX_RECORD_SEC = 60;
const MAX_UPLOAD_SEC = 90;

function mixToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  if (channels === 1) return new Float32Array(buffer.getChannelData(0));
  const length = buffer.length;
  const out = new Float32Array(length);
  for (let channel = 0; channel < channels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) out[i] += data[i] / channels;
  }
  return out;
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
}

export function useRecorder() {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [livePitch, setLivePitch] = useState<LivePitch | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisPayload | null>(null);
  const [source, setSource] = useState<SourceMeta | null>(null);
  const [progress, setProgress] = useState<AnalysisProgress>({ value: 0, stage: '' });
  const [error, setError] = useState<string | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const startTimeRef = useRef(0);
  const timerRef = useRef<number>(0);
  const pitchTimerRef = useRef(0);
  const stopRef = useRef<() => void>(() => undefined);
  const runIdRef = useRef(0);
  const statusRef = useRef<RecorderStatus>('idle');
  const sourceUrlRef = useRef<string | null>(null);
  const timeDataRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const lastUiUpdateRef = useRef(0);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const cleanupAudio = useCallback(() => {
    cancelAnimationFrame(timerRef.current);
    window.clearInterval(pitchTimerRef.current);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Recorder may already be stopping.
      }
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      void audioContextRef.current.close();
    }
    audioContextRef.current = null;
    analyserRef.current = null;
    setAnalyser(null);
    setLevel(0);
    setLivePitch(null);
  }, []);

  useEffect(() => {
    return () => {
      cleanupAudio();
      if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    };
  }, [cleanupAudio]);

  const analyzeSamples = useCallback(
    async (samples: Float32Array, sampleRate: number, name: string, blob: Blob | null) => {
      const runId = ++runIdRef.current;
      statusRef.current = 'analyzing';
      setStatus('analyzing');
      setProgress({ value: 0.03, stage: '正在读取录音' });
      setError(null);

      const worker = new Worker(new URL('../audio/analysis.worker.ts', import.meta.url), {
        type: 'module',
      });
      const finish = () => {
        worker.terminate();
      };

      try {
        const payload = await new Promise<AnalysisPayload>((resolve, reject) => {
          worker.onmessage = (event: MessageEvent) => {
            const data = event.data as
              | { type: 'progress'; stage: string; value: number }
              | { type: 'result'; payload: AnalysisPayload }
              | { type: 'error'; message: string };
            if (runId !== runIdRef.current) return;
            if (data.type === 'progress') {
              setProgress({ value: Math.max(0.03, data.value), stage: data.stage });
            } else if (data.type === 'result') {
              resolve(data.payload);
            } else if (data.type === 'error') {
              reject(new Error(data.message));
            }
          };
          worker.onerror = (event) => {
            reject(new Error(event.message || '音频分析失败，请重试。'));
          };
          const copy = new Float32Array(samples);
          worker.postMessage({ type: 'analyze', samples: copy, sampleRate }, [copy.buffer]);
        });

        if (runId !== runIdRef.current) return;
        setAnalysis(payload);
        setProgress({ value: 1, stage: '乐谱已生成' });
        statusRef.current = 'ready';
        setStatus('ready');
        if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
        const url = blob ? URL.createObjectURL(blob) : null;
        sourceUrlRef.current = url;
        setSource({
          name,
          blob,
          url,
          durationSec: payload.durationSec,
        });
      } catch (analysisError) {
        if (runId !== runIdRef.current) return;
        statusRef.current = 'error';
        setStatus('error');
        setError(analysisError instanceof Error ? analysisError.message : '音频分析失败，请重试。');
      } finally {
        finish();
      }
    },
    [],
  );

  const decodeAndAnalyze = useCallback(
    async (blob: Blob, name: string) => {
      statusRef.current = 'analyzing';
      setStatus('analyzing');
      setProgress({ value: 0.02, stage: '正在解码音频' });
      setAnalysis(null);
      setError(null);
      try {
        const context = new AudioContext();
        const arrayBuffer = await blob.arrayBuffer();
        const audioBuffer = await context.decodeAudioData(arrayBuffer.slice(0));
        await context.close();
        if (audioBuffer.duration > MAX_UPLOAD_SEC) {
          throw new Error(`音频超过 ${MAX_UPLOAD_SEC} 秒，请截取其中的旋律片段再上传。`);
        }
        if (audioBuffer.duration < 1) {
          throw new Error('音频太短，请至少包含 1 秒的人声。');
        }
        const samples = mixToMono(audioBuffer);
        await analyzeSamples(samples, audioBuffer.sampleRate, name, blob);
      } catch (decodeError) {
        statusRef.current = 'error';
        setStatus('error');
        setError(
          decodeError instanceof Error && decodeError.message.includes('音频')
            ? decodeError.message
            : '无法读取这个音频文件。请尝试 WAV、MP3、M4A 或 OGG 格式。',
        );
      }
    },
    [analyzeSamples],
  );

  const startRecording = useCallback(async () => {
    if (statusRef.current === 'recording' || statusRef.current === 'requesting') return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setError('当前浏览器不支持麦克风录音。请使用最新版 Chrome、Edge 或 Safari。');
      return;
    }
    statusRef.current = 'requesting';
    setStatus('requesting');
    setError(null);
    setAnalysis(null);
    setSource(null);
    setProgress({ value: 0, stage: '' });
    setElapsed(0);
    chunksRef.current = [];
    if (sourceUrlRef.current) {
      URL.revokeObjectURL(sourceUrlRef.current);
      sourceUrlRef.current = null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;
      const context = new AudioContext();
      audioContextRef.current = context;
      const sourceNode = context.createMediaStreamSource(stream);
      const node = context.createAnalyser();
      node.fftSize = 2048;
      node.smoothingTimeConstant = 0.65;
      sourceNode.connect(node);
      analyserRef.current = node;
      setAnalyser(node);

      const mimeType = pickMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        const type = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        cleanupAudio();
        if (!blob.size) {
          setStatus('error');
          setError('没有捕获到音频，请检查麦克风权限后重试。');
          return;
        }
        await decodeAndAnalyze(blob, '我的哼唱');
      };
      recorder.start(250);
      startTimeRef.current = performance.now();
      statusRef.current = 'recording';
      setStatus('recording');
      lastUiUpdateRef.current = 0;

      const update = () => {
        if (statusRef.current !== 'recording') return;
        const seconds = (performance.now() - startTimeRef.current) / 1000;
        const now = performance.now();
        if (now - lastUiUpdateRef.current > 80) {
          lastUiUpdateRef.current = now;
          setElapsed(seconds);
          if (analyserRef.current) {
            if (!timeDataRef.current || timeDataRef.current.length !== analyserRef.current.fftSize) {
              timeDataRef.current = new Float32Array(analyserRef.current.fftSize);
            }
            const data = timeDataRef.current;
            analyserRef.current.getFloatTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
            setLevel(Math.min(1, Math.sqrt(sum / data.length) * 5.5));
          }
        }
        if (seconds >= MAX_RECORD_SEC) {
          stopRef.current();
          return;
        }
        timerRef.current = requestAnimationFrame(update);
      };
      timerRef.current = requestAnimationFrame(update);

      pitchTimerRef.current = window.setInterval(() => {
        if (statusRef.current !== 'recording' || !analyserRef.current) return;
        if (!timeDataRef.current || timeDataRef.current.length !== analyserRef.current.fftSize) {
          timeDataRef.current = new Float32Array(analyserRef.current.fftSize);
        }
        const data = timeDataRef.current;
        analyserRef.current.getFloatTimeDomainData(data);
        if (data.some((value) => Math.abs(value) > 0.008)) {
          const pitch = detectPitch(data, context.sampleRate, 70, 1100);
          if (pitch.frequency > 0 && pitch.clarity > 0.55) {
            const midi = frequencyToMidi(pitch.frequency);
            const rounded = Math.round(midi);
            setLivePitch({
              midi: rounded,
              cents: Math.max(-50, Math.min(50, (midi - rounded) * 100)),
              frequency: pitch.frequency,
              name: midiToName(rounded),
            });
          } else {
            setLivePitch(null);
          }
        } else {
          setLivePitch(null);
        }
      }, 140);
    } catch (permissionError) {
      cleanupAudio();
      statusRef.current = 'error';
      setStatus('error');
      const name = permissionError instanceof Error ? permissionError.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError('麦克风权限被拒绝。请在浏览器的站点设置中允许麦克风，然后刷新页面重试。');
      } else if (name === 'NotFoundError') {
        setError('没有找到可用的麦克风，请连接设备后重试。');
      } else {
        setError('暂时无法打开麦克风。请检查系统权限，或先上传一段录音。');
      }
    }
  }, [cleanupAudio, decodeAndAnalyze]);

  const stopRecording = useCallback(() => {
    if (statusRef.current !== 'recording') return;
    statusRef.current = 'analyzing';
    setStatus('analyzing');
    setProgress({ value: 0.02, stage: '正在整理录音' });
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // onstop will not fire; recover.
        cleanupAudio();
        statusRef.current = 'error';
        setStatus('error');
        setError('录音结束时出现问题，请重新尝试。');
      }
    }
  }, [cleanupAudio]);
  stopRef.current = stopRecording;

  const uploadFile = useCallback(
    async (file: File) => {
      if (!file) return;
      if (file.size > 30 * 1024 * 1024) {
        setStatus('error');
        setError('文件大于 30MB，请选择更短的音频片段。');
        return;
      }
      const name = file.name.replace(/\.[^.]+$/, '') || '上传的旋律';
      await decodeAndAnalyze(file, name);
    },
    [decodeAndAnalyze],
  );

  const loadDemo = useCallback(async () => {
    statusRef.current = 'analyzing';
    setStatus('analyzing');
    setProgress({ value: 0.02, stage: '正在准备示例' });
    setAnalysis(null);
    setError(null);
    try {
      const probe = new AudioContext();
      const sampleRate = probe.sampleRate;
      await probe.close();
      const demo = createDemoTrack(sampleRate);
      const wav = encodeWav(demo.samples, demo.sampleRate);
      await analyzeSamples(demo.samples, demo.sampleRate, demo.title, wav);
    } catch (demoError) {
      statusRef.current = 'error';
      setStatus('error');
      setError(demoError instanceof Error ? demoError.message : '示例加载失败。');
    }
  }, [analyzeSamples]);

  const reset = useCallback(() => {
    runIdRef.current++;
    cleanupAudio();
    statusRef.current = 'idle';
    setStatus('idle');
    setAnalysis(null);
    setSource(null);
    setError(null);
    setElapsed(0);
    setProgress({ value: 0, stage: '' });
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    sourceUrlRef.current = null;
  }, [cleanupAudio]);

  return {
    status,
    elapsed,
    level,
    livePitch,
    analysis,
    source,
    progress,
    error,
    analyser,
    startRecording,
    stopRecording,
    uploadFile,
    loadDemo,
    reset,
    maxRecordSec: MAX_RECORD_SEC,
    setError,
  };
}
