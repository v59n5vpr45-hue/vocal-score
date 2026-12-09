import type { ScoreData } from '../types';
import { buildRenderMeasures, type RenderEvent } from '../audio/score';
import { getKeyInfo, jianpuDegree, midiToName, midiToFrequency } from '../audio/theory';

export interface JianpuRenderOptions {
  activeSourceId?: string | null;
  pageWidth?: number;
}

export interface JianpuRenderResult {
  width: number;
  height: number;
  svg: SVGSVGElement;
  notesBySource: Map<string, SVGElement[]>;
}

const SERIF = '"Songti SC","STSong","SimSun","Noto Serif SC","Source Han Serif SC",serif';
const SANS = '"Avenir Next","Segoe UI","Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function estimateWidth(events: RenderEvent[], compact = false): number {
  const glyphs = events.reduce((sum, event) => {
    const dashes = Math.max(0, Math.floor(event.duration - 1e-6) - 1);
    const dotted = Math.abs(event.duration - Math.round(event.duration)) > 1e-6;
    return sum + 28 + dashes * 16 + (dotted ? 7 : 0);
  }, 0);
  return Math.max(compact ? 168 : 220, Math.min(430, glyphs + events.length * 10 + 44));
}

function durationMarks(duration: number): { dashes: number; dotted: boolean; underlines: number } {
  let underlines = 0;
  if (duration < 1) {
    underlines = duration <= 0.25 ? 2 : 1;
  }
  const dotted = Math.abs(duration - 1.5) < 1e-6 || Math.abs(duration - 0.75) < 1e-6;
  let dashes = 0;
  if (duration >= 2) dashes = Math.floor(duration + 1e-6) - 1;
  return { dashes, dotted, underlines };
}

export function renderJianpu(
  container: HTMLElement,
  score: ScoreData,
  options: JianpuRenderOptions = {},
): JianpuRenderResult {
  container.innerHTML = '';
  const measures = buildRenderMeasures(score);
  const keyInfo = getKeyInfo(score.key);
  const pageWidth = Math.max(420, Math.min(1200, options.pageWidth ?? 1000));
  const compact = pageWidth < 700;
  const marginX = compact ? 26 : 64;
  const headerY = compact ? 104 : 132;
  const lineHeight = compact ? 78 : 92;
  const footerHeight = compact ? 44 : 58;
  const available = pageWidth - marginX * 2;
  const lines: Array<{ measures: RenderEvent[][]; widths: number[] }> = [];
  let current: RenderEvent[][] = [];
  let currentWidths: number[] = [];
  let used = 0;

  for (const measure of measures) {
    const natural = estimateWidth(measure, compact);
    if (current.length && used + natural > available) {
      lines.push({ measures: current, widths: currentWidths });
      current = [];
      currentWidths = [];
      used = 0;
    }
    current.push(measure);
    currentWidths.push(natural);
    used += natural;
  }
  if (current.length) lines.push({ measures: current, widths: currentWidths });

  const lineCount = Math.max(1, lines.length);
  const pageHeight = headerY + lineCount * lineHeight + footerHeight;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${pageWidth} ${pageHeight}`,
    width: pageWidth,
    height: pageHeight,
    role: 'img',
    'aria-label': `${score.title} 简谱`,
  });
  svg.classList.add('score-svg', 'jianpu-svg');
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';
  container.appendChild(svg);

  svg.appendChild(
    svgEl('rect', { x: 0, y: 0, width: pageWidth, height: pageHeight, fill: '#fffdf8' }),
  );
  svg.appendChild(svgEl('rect', { x: 0, y: 0, width: 6, height: pageHeight, fill: '#c8553d' }));

  const title = svgEl('text', {
    x: marginX,
    y: compact ? 36 : 52,
    fill: '#202723',
    'font-family': SERIF,
    'font-size': compact ? 26 : 34,
    'font-weight': 600,
    'letter-spacing': 1.2,
  });
  title.textContent = score.title;
  svg.appendChild(title);

  const subtitle = svgEl('text', {
    x: marginX,
    y: compact ? 56 : 80,
    fill: '#7b8179',
    'font-family': SANS,
    'font-size': compact ? 9 : 12,
    'letter-spacing': 1.4,
  });
  subtitle.textContent = `${score.subtitle} · 简谱`.toUpperCase();
  svg.appendChild(subtitle);

  const meta = svgEl('text', {
    x: pageWidth - marginX,
    y: compact ? 36 : 52,
    fill: '#4d554f',
    'font-family': SANS,
    'font-size': compact ? 8 : 11,
    'letter-spacing': 0.7,
    'text-anchor': 'end',
  });
  meta.textContent = `1 = ${keyInfo.short.replace('m', '')}${score.key.mode === 'minor' ? '（小调）' : ''}   ·   ${score.timeSignature.beats}/${score.timeSignature.beatUnit}   ·   BPM ${score.bpm}`;
  svg.appendChild(meta);

  svg.appendChild(
    svgEl('line', {
      x1: marginX,
      y1: compact ? 72 : 98,
      x2: pageWidth - marginX,
      y2: compact ? 72 : 98,
      stroke: '#d9d3c5',
      'stroke-width': 1,
    }),
  );

  const medianPitch =
    score.notes.length > 0
      ? [...score.notes].map((note) => note.midi).sort((a, b) => a - b)[
          Math.floor(score.notes.length / 2)
        ]
      : 60;
  const candidates = [36, 48, 60, 72, 84].map((octave) => octave + keyInfo.tonic);
  const referenceTonic = candidates.reduce(
    (best, candidate) =>
      Math.abs(candidate - medianPitch) < Math.abs(best - medianPitch) ? candidate : best,
    candidates[0],
  );

  const notesBySource = new Map<string, SVGElement[]>();
  const notePositions = new Map<string, { x: number; y: number; line: number }>();

  let globalMeasure = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    const y = headerY + lineIndex * lineHeight + (compact ? 18 : 20);
    const lineWidth = Math.min(available, line.widths.reduce((a, b) => a + b, 0));
    const scale = lineWidth / line.widths.reduce((a, b) => a + b, 0);
    let x = marginX;
    const lineStart = x;

    for (let measureIndex = 0; measureIndex < line.measures.length; measureIndex++) {
      const events = line.measures[measureIndex];
      const width = line.widths[measureIndex] * scale;
      const isLast = globalMeasure === measures.length - 1;

      // Measure number, very quietly, above the bar.
      const number = svgEl('text', {
        x: x + 3,
        y: y - (compact ? 34 : 42),
        fill: '#a7a59a',
        'font-family': SANS,
        'font-size': compact ? 7 : 8.5,
        'letter-spacing': 0.7,
      });
      number.textContent = String(globalMeasure + 1).padStart(2, '0');
      svg.appendChild(number);

      const innerWidth = width - 26;
      const naturalTotal = events.reduce((sum, event) => sum + glyphWidth(event, score), 0);
      const gap = Math.max(4, Math.min(18, (innerWidth - naturalTotal) / Math.max(1, events.length)));
      const total = naturalTotal + gap * Math.max(0, events.length - 1);
      let cursor = x + 13 + Math.max(0, (innerWidth - total) / 2);

      for (const event of events) {
        const group = svgEl('g', {
          class: 'jianpu-note',
          'data-source': event.sourceId ?? '',
        });
        if (event.sourceId && event.sourceId === options.activeSourceId) {
          group.classList.add('is-playing');
        }

        const marks = durationMarks(event.duration);
        const jianpu =
          event.kind === 'rest'
            ? { degree: 0, accidental: 0 }
            : jianpuDegree(event.midi, score.key);
        const octaveShift =
          event.kind === 'rest' ? 0 : Math.floor((event.midi - referenceTonic) / 12);

        const accidentalWidth = jianpu.accidental !== 0 ? 11 : 0;
        const numberX = cursor + accidentalWidth + 7;
        if (jianpu.accidental !== 0) {
          const accidental = svgEl('text', {
            x: cursor + 2,
            y: y - 1,
            fill: '#424b45',
            'font-family': SERIF,
            'font-size': 13,
            'font-weight': 600,
          });
          accidental.textContent = jianpu.accidental > 0 ? '♯' : '♭';
          group.appendChild(accidental);
        }

        const number = svgEl('text', {
          x: numberX,
          y,
          fill: event.kind === 'rest' ? '#92978f' : '#242b27',
          'font-family': SERIF,
          'font-size': 22,
          'font-weight': 500,
          'text-anchor': 'middle',
        });
        number.textContent = event.kind === 'rest' ? '0' : String(jianpu.degree);
        group.appendChild(number);

        // Octave dots.
        for (let dot = 0; dot < Math.abs(octaveShift); dot++) {
          const dotY = octaveShift > 0 ? y - 29 - dot * 5.5 : y + 12 + dot * 5.5;
          group.appendChild(
            svgEl('circle', {
              cx: numberX,
              cy: dotY,
              r: 1.65,
              fill: event.kind === 'rest' ? '#92978f' : '#242b27',
            }),
          );
        }

        // Duration underlines. Keep them clear of low-octave dots.
        const underlineBase = octaveShift < 0 ? 18 : 8;
        for (let u = 0; u < marks.underlines; u++) {
          const underlineY = y + underlineBase + u * 4.2;
          group.appendChild(
            svgEl('line', {
              x1: numberX - 8,
              y1: underlineY,
              x2: numberX + 8,
              y2: underlineY,
              stroke: event.kind === 'rest' ? '#92978f' : '#242b27',
              'stroke-width': 1.05,
              'stroke-linecap': 'round',
            }),
          );
        }

        if (marks.dotted) {
          group.appendChild(
            svgEl('circle', {
              cx: numberX + 11,
              cy: y - 4,
              r: 1.7,
              fill: event.kind === 'rest' ? '#92978f' : '#242b27',
            }),
          );
        }

        // Dashes extend a note by whole beats.
        for (let dash = 0; dash < marks.dashes; dash++) {
          const dashX = numberX + 16 + dash * 15;
          group.appendChild(
            svgEl('line', {
              x1: dashX,
              y1: y - 6,
              x2: dashX + 9,
              y2: y - 6,
              stroke: event.kind === 'rest' ? '#92978f' : '#242b27',
              'stroke-width': 1.3,
              'stroke-linecap': 'round',
            }),
          );
        }

        if (event.sourceId) {
          notePositions.set(event.sourceId, { x: numberX, y, line: lineIndex });
          const list = notesBySource.get(event.sourceId) ?? [];
          list.push(group);
          notesBySource.set(event.sourceId, list);
        }

        svg.appendChild(group);
        cursor += glyphWidth(event, score) + gap;
      }

      // Barline at the end of the measure; double at the end of the piece.
      const barX = x + width;
      if (isLast) {
        svg.appendChild(
          svgEl('line', {
            x1: barX - 4,
            y1: y - 31,
            x2: barX - 4,
            y2: y + 15,
            stroke: '#343b37',
            'stroke-width': 1,
          }),
        );
        svg.appendChild(
          svgEl('line', {
            x1: barX,
            y1: y - 31,
            x2: barX,
            y2: y + 15,
            stroke: '#343b37',
            'stroke-width': 2.4,
          }),
        );
      } else {
        svg.appendChild(
          svgEl('line', {
            x1: barX,
            y1: y - 31,
            x2: barX,
            y2: y + 15,
            stroke: '#aeb1a7',
            'stroke-width': 1,
          }),
        );
      }

      x += width;
      globalMeasure++;
    }

    // System-start bracket and key cue on later lines.
    if (lineIndex === 0) {
      const cue = svgEl('text', {
        x: lineStart - 8,
        y: y - 31,
        fill: '#8f948b',
        'font-family': SANS,
        'font-size': 9,
        'letter-spacing': 0.6,
        'text-anchor': 'end',
      });
      cue.textContent = `1=${keyInfo.short.replace('m', '')}`;
      svg.appendChild(cue);
    }
  }

  // Ties are drawn as fine arcs above the numbers.
  for (let i = 1; i < score.notes.length; i++) {
    const previous = score.notes[i - 1];
    const current = score.notes[i];
    if (!current.tieFromPrev) continue;
    const a = notePositions.get(previous.id);
    const b = notePositions.get(current.id);
    if (!a || !b || a.line !== b.line) continue;
    const startX = a.x + 10;
    const endX = b.x - 10;
    if (endX <= startX) continue;
    const midX = (startX + endX) / 2;
    const path = svgEl('path', {
      d: `M ${startX} ${a.y - 20} Q ${midX} ${a.y - 31} ${endX} ${b.y - 20}`,
      fill: 'none',
      stroke: '#68716a',
      'stroke-width': 0.9,
    });
    svg.appendChild(path);
  }

  const footerY = headerY + lineCount * lineHeight + (compact ? 10 : 16);
  svg.appendChild(
    svgEl('line', {
      x1: marginX,
      y1: footerY,
      x2: pageWidth - marginX,
      y2: footerY,
      stroke: '#e4ded1',
      'stroke-width': 1,
    }),
  );
  const footer = svgEl('text', {
    x: marginX,
    y: footerY + (compact ? 14 : 20),
    fill: '#9a998f',
    'font-family': SANS,
    'font-size': compact ? 7 : 9,
    'letter-spacing': 0.9,
  });
  footer.textContent = compact
    ? `声谱 VOCALSCORE · 简谱 1 = ${keyInfo.short.replace('m', '')}`
    : '声谱 VOCALSCORE   ·   简谱   1 = ' + keyInfo.short.replace('m', '') + '   ·   数字上方 / 下方圆点表示高低八度';
  svg.appendChild(footer);

  const range = svgEl('text', {
    x: pageWidth - marginX,
    y: footerY + (compact ? 14 : 20),
    fill: '#9a998f',
    'font-family': SANS,
    'font-size': compact ? 7 : 9,
    'letter-spacing': 0.8,
    'text-anchor': 'end',
  });
  range.textContent = `音域 ${midiToName(score.range.low, keyInfo.sharps < 0)} – ${midiToName(score.range.high, keyInfo.sharps < 0)}`;
  svg.appendChild(range);

  // A subtle guide for the first note's frequency is unnecessary on the sheet,
  // but keeping it in the DOM helps future accessibility tooling.
  svg.setAttribute('data-tonic-hz', String(midiToFrequency(referenceTonic).toFixed(2)));

  return { width: pageWidth, height: pageHeight, svg, notesBySource };
}

function glyphWidth(event: RenderEvent, score: ScoreData): number {
  const marks = durationMarks(event.duration);
  const accidental =
    event.kind === 'note' && jianpuDegree(event.midi, score.key).accidental !== 0 ? 11 : 0;
  return 26 + marks.dashes * 15 + (marks.dotted ? 7 : 0) + accidental;
}
