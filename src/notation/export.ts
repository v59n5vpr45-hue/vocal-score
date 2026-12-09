import type { ScoreData } from '../types';
import { getKeyInfo } from '../audio/theory';
import { measureBeats } from '../audio/score';

export function safeFilename(name: string, extension: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return `${clean || 'vocal-score'}-${new Date().toISOString().slice(0, 10)}.${extension}`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadSvg(svg: SVGSVGElement, filename: string): void {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const width = svg.getAttribute('viewBox')?.split(' ')[2] ?? String(svg.clientWidth);
  const height = svg.getAttribute('viewBox')?.split(' ')[3] ?? String(svg.clientHeight);
  clone.setAttribute('width', width);
  clone.setAttribute('height', height);
  clone.style.width = '';
  clone.style.height = '';
  clone.style.display = 'block';
  const source = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
  downloadBlob(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }), filename);
}

export async function downloadPng(svg: SVGSVGElement, filename: string, scale = 2): Promise<void> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const viewBox = (svg.getAttribute('viewBox') ?? '0 0 1000 1200').split(' ').map(Number);
  const width = viewBox[2] || 1000;
  const height = viewBox[3] || 1200;
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.style.width = '';
  clone.style.height = '';
  clone.style.display = 'block';
  const serialized = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('无法渲染图片。'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器不支持图片导出。');
    context.fillStyle = '#fffdf8';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('图片生成失败。');
    downloadBlob(png, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function variableLength(value: number): number[] {
  let buffer = value & 0x7f;
  const bytes: number[] = [];
  while ((value >>= 7)) {
    buffer <<= 8;
    buffer |= 0x80;
    buffer += value & 0x7f;
  }
  while (true) {
    bytes.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return bytes;
}

function trackChunk(events: Uint8Array[]): Uint8Array {
  const eventsLength = events.reduce((sum, event) => sum + event.length, 0);
  const chunkLength = eventsLength + 4;
  const out = new Uint8Array(8 + chunkLength);
  let offset = 0;
  const put = (...bytes: number[]) => {
    for (const byte of bytes) out[offset++] = byte;
  };
  const putString = (value: string) => {
    for (let i = 0; i < value.length; i++) out[offset++] = value.charCodeAt(i);
  };
  putString('MTrk');
  put((chunkLength >>> 24) & 0xff, (chunkLength >>> 16) & 0xff, (chunkLength >>> 8) & 0xff, chunkLength & 0xff);
  for (const event of events) {
    out.set(event, offset);
    offset += event.length;
  }
  put(0, 0xff, 0x2f, 0x00);
  return out;
}

export function scoreToMidi(score: ScoreData): Blob {
  const PPQ = 480;
  const ticksPerBeat = PPQ;
  interface MidiEvent {
    tick: number;
    priority: number;
    bytes: number[];
  }
  const events: MidiEvent[] = [];

  const pushMeta = (bytes: number[]) => {
    events.push({ tick: 0, priority: 0, bytes });
  };
  const tempo = Math.round(60000000 / score.bpm);
  pushMeta([0xff, 0x51, 0x03, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff]);
  const denominator = Math.log2(score.timeSignature.beatUnit) | 0;
  pushMeta([0xff, 0x58, 0x04, score.timeSignature.beats, denominator, 24, 8]);
  const keyInfo = getKeyInfo(score.key);
  const sf = keyInfo.sharps < 0 ? 256 + keyInfo.sharps : keyInfo.sharps;
  pushMeta([0xff, 0x59, 0x02, sf & 0xff, score.key.mode === 'minor' ? 1 : 0]);

  // Merge segments that were split only to cross a barline, so the tie is
  // exported as one sustained MIDI note instead of two re-articulated notes.
  const merged = new Map<
    number,
    { midi: number; start: number; end: number; confidence: number }
  >();
  for (const note of score.notes) {
    const existing = merged.get(note.sourceIndex);
    if (existing) {
      existing.end = Math.max(existing.end, note.start + note.duration);
      existing.confidence = Math.max(existing.confidence, note.confidence);
    } else {
      merged.set(note.sourceIndex, {
        midi: note.midi,
        start: note.start,
        end: note.start + note.duration,
        confidence: note.confidence,
      });
    }
  }

  for (const note of merged.values()) {
    const start = Math.round(note.start * ticksPerBeat);
    const end = Math.max(start + 30, Math.round(note.end * ticksPerBeat));
    events.push({
      tick: start,
      priority: 1,
      bytes: [0x90, note.midi, Math.max(45, Math.min(110, Math.round(58 + note.confidence * 35)))],
    });
    events.push({ tick: end, priority: 0, bytes: [0x80, note.midi, 0] });
  }

  events.sort((a, b) => a.tick - b.tick || a.priority - b.priority || a.bytes[1] - b.bytes[1]);
  const encoded: Uint8Array[] = [];
  let previousTick = 0;
  for (const event of events) {
    const delta = variableLength(Math.max(0, event.tick - previousTick));
    previousTick = event.tick;
    encoded.push(new Uint8Array([...delta, ...event.bytes]));
  }

  const track = trackChunk(encoded);
  const header = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x01, 0x01, 0xe0,
  ]);
  const bytes = new Uint8Array(header.length + track.length);
  bytes.set(header, 0);
  bytes.set(track, header.length);
  return new Blob([bytes], { type: 'audio/midi' });
}

export function downloadMidi(score: ScoreData, filename: string): void {
  downloadBlob(scoreToMidi(score), filename);
}

export function printSvg(svg: SVGSVGElement, title: string): void {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const viewBox = (svg.getAttribute('viewBox') ?? '0 0 1000 1200').split(' ').map(Number);
  const width = viewBox[2] || 1000;
  const height = viewBox[3] || 1200;
  const popup = window.open('', '_blank', 'width=1080,height=1400');
  if (!popup) return;
  popup.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />
    <title>${title.replace(/[<>&]/g, '')}</title>
    <style>
      @page { size: auto; margin: 10mm; }
      html, body { margin: 0; background: #fff; }
      body { display: flex; align-items: flex-start; justify-content: center; }
      svg { width: 100%; max-width: ${width}px; height: auto; display: block; }
    </style></head><body>${new XMLSerializer().serializeToString(clone)}</body></html>`);
  popup.document.close();
  popup.focus();
  setTimeout(() => popup.print(), 450);
}

export function totalDurationSec(score: ScoreData, rate = 1): number {
  return (measureBeats(score.timeSignature) * score.measureCount * 60) / score.bpm / rate;
}
