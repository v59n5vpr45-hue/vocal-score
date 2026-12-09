import { useEffect, useRef, useState } from 'react';
import type { ScoreData } from '../types';
import { renderStaff } from '../notation/renderStaff';
import { renderJianpu } from '../notation/renderJianpu';
import { MusicIcon, SparkIcon } from './Icons';

export type ScoreView = 'staff' | 'jianpu';

interface ScorePaperProps {
  score: ScoreData | null;
  view: ScoreView;
  showNoteNames: boolean;
  activeSourceId: string | null;
  analyzing: boolean;
  analysisProgress: { value: number; stage: string };
  onSvgReady?: (svg: SVGSVGElement | null) => void;
  onExample: () => void;
  onGuide: () => void;
}

export function ScorePaper({
  score,
  view,
  showNoteNames,
  activeSourceId,
  analyzing,
  analysisProgress,
  onSvgReady,
  onExample,
  onGuide,
}: ScorePaperProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const notesRef = useRef<Map<string, SVGElement[]>>(new Map());
  const [pageWidth, setPageWidth] = useState(() => {
    if (typeof window === 'undefined') return 1000;
    if (window.innerWidth <= 440) return 480;
    if (window.innerWidth <= 760) return 620;
    return 1000;
  });

  useEffect(() => {
    const updateWidth = () => {
      const next = window.innerWidth <= 440 ? 480 : window.innerWidth <= 760 ? 620 : 1000;
      setPageWidth((current) => (current === next ? current : next));
    };
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !score) {
      onSvgReady?.(null);
      return;
    }
    try {
      const result =
        view === 'staff'
          ? renderStaff(container, score, { showNoteNames, activeSourceId, pageWidth })
          : renderJianpu(container, score, { activeSourceId, pageWidth });
      notesRef.current = result.notesBySource;
      onSvgReady?.(result.svg);
    } catch (error) {
      console.error('Score render failed', error);
      container.innerHTML = '';
      onSvgReady?.(null);
    }
  }, [score, view, showNoteNames, onSvgReady, pageWidth]);

  useEffect(() => {
    const svg = containerRef.current?.querySelector('svg');
    if (!svg) return;
    svg.querySelectorAll('.is-playing').forEach((element) => element.classList.remove('is-playing'));
    if (!activeSourceId) return;
    const elements = notesRef.current.get(activeSourceId);
    elements?.forEach((element) => element.classList.add('is-playing'));
  }, [activeSourceId, score, view]);

  return (
    <div className="score-paper-shell">
      <div className={`paper-wrap ${!score ? 'is-empty' : ''}`}>
        <div className={`paper ${score ? 'has-score' : ''}`}>
          {score ? (
          <div ref={containerRef} className="score-canvas" />
        ) : (
          <div className="empty-score">
            <div className="empty-score-head">
              <span className="empty-kicker">YOUR MELODY, NOTATED</span>
              <h2>你的旋律，会在这里落笔</h2>
              <p>录下一段哼唱，声谱会辨认音高和节奏，把声音整理成可以阅读、打印和分享的乐谱。</p>
            </div>
            <div className="empty-staff" aria-hidden="true">
              {Array.from({ length: 5 }).map((_, index) => (
                <span key={index} className="staff-line" />
              ))}
              <span className="empty-clef">𝄞</span>
              <span className="empty-note note-one">♪</span>
              <span className="empty-note note-two">♫</span>
              <span className="empty-note note-three">♪</span>
              <span className="empty-caption">A4 · 440 Hz</span>
            </div>
            <div className="empty-steps">
              <div className="empty-step">
                <span className="step-index">01</span>
                <div>
                  <strong>唱一小段</strong>
                  <p>安静环境，靠近麦克风，单声部哼唱 5–30 秒。</p>
                </div>
              </div>
              <div className="empty-step">
                <span className="step-index">02</span>
                <div>
                  <strong>听见音高与节拍</strong>
                  <p>逐帧分析音高，估计调性、速度与节奏网格。</p>
                </div>
              </div>
              <div className="empty-step">
                <span className="step-index">03</span>
                <div>
                  <strong>选择五线谱或简谱</strong>
                  <p>随时切换谱式，调整调号、拍号和速度，导出图片或 MIDI。</p>
                </div>
              </div>
            </div>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={onExample}>
                <SparkIcon size={16} />
                先听一段示例
              </button>
              <button type="button" className="btn btn-text" onClick={onGuide}>
                第一次使用？查看指南
              </button>
            </div>
            <div className="empty-footnote">
              <MusicIcon size={14} />
              支持五线谱 / 简谱 · 音频不会离开你的设备
            </div>
          </div>
        )}
          {analyzing && (
            <div className="paper-loading" role="status" aria-live="polite">
              <div className="loading-orbit">
                <span />
                <span />
                <span />
              </div>
              <strong>正在把声音整理成谱</strong>
              <p>
                {analysisProgress.stage || '分析音高、切分节奏、判断调性'} ·{' '}
                {Math.round(analysisProgress.value * 100)}%
              </p>
              <div className="loading-progress">
                <span style={{ width: `${Math.round(analysisProgress.value * 100)}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
