import {
  Accidental,
  Annotation,
  Barline,
  Beam,
  Formatter,
  Fraction,
  Renderer,
  Stave,
  StaveNote,
  StaveTie,
  Voice,
} from 'vexflow';
import type { ScoreData } from '../types';
import { buildRenderMeasures, type RenderEvent } from '../audio/score';
import { getKeyInfo, midiToName, spellMidi } from '../audio/theory';

export interface StaffRenderOptions {
  showNoteNames?: boolean;
  activeSourceId?: string | null;
  pageWidth?: number;
}

export interface StaffRenderResult {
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

export function renderStaff(
  container: HTMLDivElement,
  score: ScoreData,
  options: StaffRenderOptions = {},
): StaffRenderResult {
  container.innerHTML = '';
  const measures = buildRenderMeasures(score);
  const pageWidth = Math.max(420, Math.min(1200, options.pageWidth ?? 1000));
  const compact = pageWidth < 700;
  const marginX = compact ? 28 : 64;
  const headerY = compact ? 116 : 152;
  const systemHeight = compact ? 112 : 132;
  const footerHeight = compact ? 46 : 58;
  const available = pageWidth - marginX * 2;
  const perLine = compact ? 2 : Math.max(1, Math.floor(available / 208));
  const lines: RenderEvent[][][] = [];
  for (let i = 0; i < measures.length; i += perLine) {
    lines.push(measures.slice(i, i + perLine));
  }
  const lineCount = Math.max(1, lines.length);
  const pageHeight = headerY + lineCount * systemHeight + footerHeight;

  const renderer = new Renderer(container, Renderer.Backends.SVG);
  renderer.resize(pageWidth, pageHeight);
  const context = renderer.getContext();
  const svg = container.querySelector('svg');
  if (!svg) throw new Error('无法创建乐谱画布。');
  svg.setAttribute('viewBox', `0 0 ${pageWidth} ${pageHeight}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.classList.add('score-svg');
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';

  const background = svgEl('rect', {
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
    fill: '#fffdf8',
  });
  svg.insertBefore(background, svg.firstChild);

  // A restrained vermilion rule is the visual signature of the sheet.
  svg.appendChild(
    svgEl('rect', {
      x: 0,
      y: 0,
      width: 6,
      height: pageHeight,
      fill: '#c8553d',
    }),
  );
  const titleNode = svgEl('text', {
    x: marginX,
    y: compact ? 38 : 52,
    fill: '#202723',
    'font-family': SERIF,
    'font-size': compact ? 26 : 34,
    'font-weight': 600,
    'letter-spacing': 1.2,
  });
  titleNode.textContent = score.title;
  svg.appendChild(titleNode);

  const subtitle = svgEl('text', {
    x: marginX,
    y: compact ? 58 : 80,
    fill: '#7b8179',
    'font-family': SANS,
    'font-size': compact ? 9 : 12,
    'letter-spacing': 1.4,
  });
  subtitle.textContent = score.subtitle.toUpperCase();
  svg.appendChild(subtitle);

  const keyInfo = getKeyInfo(score.key);
  const meta = svgEl('text', {
    x: pageWidth - marginX,
    y: compact ? 38 : 52,
    fill: '#4d554f',
    'font-family': SANS,
    'font-size': compact ? 8 : 11,
    'letter-spacing': 0.5,
    'text-anchor': 'end',
  });
  meta.textContent = `${score.timeSignature.beats}/${score.timeSignature.beatUnit}   ·   BPM ${score.bpm}   ·   1 = ${keyInfo.short.replace('m', '')}${score.key.mode === 'minor' ? '（小调）' : ''}`;
  svg.appendChild(meta);

  const rule = svgEl('line', {
    x1: marginX,
    y1: compact ? 74 : 98,
    x2: pageWidth - marginX,
    y2: compact ? 74 : 98,
    stroke: '#d9d3c5',
    'stroke-width': 1,
  });
  svg.appendChild(rule);

  const notesBySource = new Map<string, SVGElement[]>();
  const tieRecords: Array<{
    first: StaveNote;
    last: StaveNote;
    firstLine: number;
    lastLine: number;
  }> = [];
  const lastNoteForSource = new Map<string, { note: StaveNote; line: number }>();

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    const measureWidth = Math.min(compact ? 250 : 320, available / Math.max(1, line.length));
    const y = headerY + lineIndex * systemHeight;
    let x = marginX;

    for (let measureIndex = 0; measureIndex < line.length; measureIndex++) {
      const events = line[measureIndex];
      const globalMeasure = lineIndex * perLine + measureIndex;
      const isLineStart = measureIndex === 0;
      const isFirstMeasure = globalMeasure === 0;
      const isLastMeasure = globalMeasure === measures.length - 1;
      const width = measureWidth;

      const stave = new Stave(x, y, width);
      if (isLineStart) stave.addClef('treble');
      if (isLineStart) stave.addKeySignature(keyInfo.vexflow);
      if (isFirstMeasure) stave.addTimeSignature(`${score.timeSignature.beats}/${score.timeSignature.beatUnit}`);
      if (isLastMeasure) stave.setEndBarType(Barline.type.END);
      stave.setContext(context).draw();

      const measureNumber = svgEl('text', {
        x: x + 4,
        y: y - 16,
        fill: '#9a998f',
        'font-family': SANS,
        'font-size': compact ? 7.5 : 9,
        'letter-spacing': 0.8,
      });
      measureNumber.textContent = String(globalMeasure + 1).padStart(2, '0');
      svg.appendChild(measureNumber);

      const noteObjects: StaveNote[] = [];
      const noteMeta: Array<{ event: RenderEvent; note: StaveNote }> = [];

      for (const event of events) {
        const duration = durationToVex(event.duration) + (event.kind === 'rest' ? 'r' : '');
        if (event.kind === 'rest') {
          const rest = new StaveNote({ keys: ['b/4'], duration, clef: 'treble' });
          rest.setStyle({ fillStyle: '#858b83', strokeStyle: '#858b83' });
          noteObjects.push(rest);
          continue;
        }
        const spelled = spellMidi(event.midi, score.key);
        const note = new StaveNote({
          keys: [spelled.key],
          duration,
          clef: 'treble',
          auto_stem: true,
        });
        if (options.showNoteNames) {
          const annotation = new Annotation(midiToName(event.midi, getKeyInfo(score.key).sharps < 0));
          annotation.setFont(SANS, 7.5, 'normal');
          annotation.setVerticalJustification(Annotation.VerticalJustify.BOTTOM);
          note.addModifier(annotation, 0);
        }
        noteObjects.push(note);
        noteMeta.push({ event, note });
      }

      const voice = new Voice({
        num_beats: score.timeSignature.beats,
        beat_value: score.timeSignature.beatUnit,
      }).setMode(Voice.Mode.SOFT);
      voice.addTickables(noteObjects);
      Accidental.applyAccidentals([voice], keyInfo.vexflow);

      const beams = Beam.generateBeams(noteObjects, {
        groups: [new Fraction(1, 4)],
        beam_rests: false,
        maintain_stem_directions: false,
      });
      const formatter = new Formatter();
      formatter.joinVoices([voice]).formatToStave([voice], stave, { align_rests: true });
      voice.draw(context, stave);
      beams.forEach((beam) => beam.setContext(context).draw());

      for (const { event, note } of noteMeta) {
        const element = note.getSVGElement();
        if (!element) continue;
        element.classList.add('staff-note');
        element.setAttribute('data-source', event.sourceId ?? '');
        if (options.activeSourceId && event.sourceId === options.activeSourceId) {
          element.classList.add('is-playing');
        }
        const list = notesBySource.get(event.sourceId ?? '') ?? [];
        list.push(element);
        notesBySource.set(event.sourceId ?? '', list);

        if (event.tieFromPrev && event.sourceId) {
          const previous = lastNoteForSource.get(event.sourceId);
          if (previous && previous.line === lineIndex) {
            tieRecords.push({
              first: previous.note,
              last: note,
              firstLine: previous.line,
              lastLine: lineIndex,
            });
          }
        }
        if (event.sourceId) {
          lastNoteForSource.set(event.sourceId, { note, line: lineIndex });
        }
      }

      x += width;
    }
  }

  for (const tie of tieRecords) {
    if (tie.firstLine !== tie.lastLine) continue;
    new StaveTie({
      first_note: tie.first,
      last_note: tie.last,
      first_indices: [0],
      last_indices: [0],
    })
      .setContext(context)
      .draw();
  }

  const footerY = headerY + lineCount * systemHeight + (compact ? 12 : 18);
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
    y: footerY + (compact ? 15 : 20),
    fill: '#9a998f',
    'font-family': SANS,
    'font-size': compact ? 7 : 9,
    'letter-spacing': 0.9,
  });
  footer.textContent = compact
    ? '声谱 VOCALSCORE · 自动听写'
    : '声谱 VOCALSCORE   ·   人声旋律自动听写   ·   全部处理均在本机完成';
  svg.appendChild(footer);

  const range = svgEl('text', {
    x: pageWidth - marginX,
    y: footerY + (compact ? 15 : 20),
    fill: '#9a998f',
    'font-family': SANS,
    'font-size': compact ? 7 : 9,
    'letter-spacing': 0.8,
    'text-anchor': 'end',
  });
  range.textContent = `音域 ${midiToName(score.range.low, getKeyInfo(score.key).sharps < 0)} – ${midiToName(
    score.range.high,
    getKeyInfo(score.key).sharps < 0,
  )}`;
  svg.appendChild(range);

  return { width: pageWidth, height: pageHeight, svg, notesBySource };
}

function durationToVex(duration: number): string {
  if (Math.abs(duration - 4) < 1e-6) return 'w';
  if (Math.abs(duration - 3) < 1e-6) return 'hd';
  if (Math.abs(duration - 2) < 1e-6) return 'h';
  if (Math.abs(duration - 1.5) < 1e-6) return 'qd';
  if (Math.abs(duration - 1) < 1e-6) return 'q';
  if (Math.abs(duration - 0.75) < 1e-6) return '8d';
  if (Math.abs(duration - 0.5) < 1e-6) return '8';
  return '16';
}
