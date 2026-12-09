/// <reference lib="webworker" />
import { analyzeAudio } from './analyze';
import type { AnalysisPayload } from '../types';

interface AnalyzeRequest {
  type: 'analyze';
  samples: Float32Array;
  sampleRate: number;
}

type Response =
  | { type: 'progress'; stage: string; value: number }
  | { type: 'result'; payload: AnalysisPayload }
  | { type: 'error'; message: string };

const scope = self as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<AnalyzeRequest>) => {
  if (event.data?.type !== 'analyze') return;
  try {
    const payload = await analyzeAudio(event.data.samples, event.data.sampleRate, (stage, value) => {
      const message: Response = { type: 'progress', stage, value };
      scope.postMessage(message);
    });
    const message: Response = { type: 'result', payload };
    scope.postMessage(message);
  } catch (error) {
    const message: Response = {
      type: 'error',
      message: error instanceof Error ? error.message : '音频分析失败，请换一段录音重试。',
    };
    scope.postMessage(message);
  }
};

export {};
