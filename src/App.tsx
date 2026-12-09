import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeySignature, ScoreData, TimeSignature } from './types';
import { useRecorder } from './hooks/useRecorder';
import { buildScore, measureBeats } from './audio/score';
import { getKeyInfo, KEY_OPTIONS, midiToName } from './audio/theory';
import { playScore, type PlaybackHandle } from './audio/playback';
import {
  downloadMidi,
  downloadPng,
  downloadSvg,
  printSvg,
  safeFilename,
} from './notation/export';
import { ScorePaper, type ScoreView } from './components/ScorePaper';
import { Waveform } from './components/Waveform';
import {
  ArrowIcon,
  ChevronDownIcon,
  CloseIcon,
  DownloadIcon,
  HeadphonesIcon,
  InfoIcon,
  LockIcon,
  LogoMark,
  MetronomeIcon,
  MicIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  SlidersIcon,
  SparkIcon,
  StopIcon,
  UploadIcon,
} from './components/Icons';

const DEFAULT_TIME: TimeSignature = { beats: 4, beatUnit: 4 };

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatTimer(value: number): string {
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  const tenths = Math.floor((value % 1) * 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

function keyValue(key: KeySignature): string {
  return `${key.tonic}:${key.mode}`;
}

function parseKey(value: string): KeySignature {
  const [tonic, mode] = value.split(':');
  return { tonic: Number(tonic), mode: mode === 'minor' ? 'minor' : 'major' };
}

export default function App() {
  const recorder = useRecorder();
  const {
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
  } = recorder;

  const [view, setView] = useState<ScoreView>('staff');
  const [showNoteNames, setShowNoteNames] = useState(false);
  const [bpm, setBpm] = useState(96);
  const [bpmText, setBpmText] = useState('96');
  const [timeSignature, setTimeSignature] = useState<TimeSignature>(DEFAULT_TIME);
  const [key, setKey] = useState<KeySignature>({ tonic: 0, mode: 'major' });
  const [title, setTitle] = useState('');
  const [toast, setToast] = useState<{ message: string; tone: 'default' | 'error' } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);
  const [rate, setRate] = useState(1);
  const [metronome, setMetronome] = useState(false);
  const [sourcePlaying, setSourcePlaying] = useState(false);
  const [sourceProgress, setSourceProgress] = useState(0);
  const [scoreSvg, setScoreSvg] = useState<SVGSVGElement | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackRef = useRef<PlaybackHandle | null>(null);
  const lastAnalysisRef = useRef<typeof analysis>(null);
  const activeRef = useRef<string | null>(null);
  const lastFrameRef = useRef(0);
  const exportRef = useRef<HTMLDivElement | null>(null);

  const score = useMemo<ScoreData | null>(() => {
    if (!analysis) return null;
    try {
      return buildScore(analysis, {
        bpm,
        timeSignature,
        key,
        title: title || source?.name,
      });
    } catch (buildError) {
      console.error(buildError);
      return null;
    }
  }, [analysis, bpm, timeSignature, key, title, source?.name]);

  const duration = useMemo(() => {
    if (!score) return 0;
    return (measureBeats(score.timeSignature) * score.measureCount * 60) / score.bpm / rate;
  }, [score, rate]);

  const keyInfo = useMemo(() => getKeyInfo(key), [key]);

  const showToast = useCallback((message: string, tone: 'default' | 'error' = 'default') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!analysis || analysis === lastAnalysisRef.current) return;
    lastAnalysisRef.current = analysis;
    setBpm(Math.round(analysis.bpm));
    setBpmText(String(Math.round(analysis.bpm)));
    setKey(analysis.key);
    setTimeSignature(DEFAULT_TIME);
    setTitle(source?.name ?? '未命名旋律');
    setPlayProgress(0);
    setSourceProgress(0);
    setActiveSourceId(null);
    showToast(`听写完成 · 识别到 ${analysis.notes.length} 个音符`);
    if (window.innerWidth <= 900) {
      window.setTimeout(() => {
        document.querySelector('.score-panel')?.scrollIntoView({
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          block: 'start',
        });
      }, 240);
    }
  }, [analysis, source?.name, showToast]);

  useEffect(() => {
    if (error) showToast(error, 'error');
  }, [error, showToast]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!exportOpen) return;
    const close = (event: MouseEvent) => {
      if (!exportRef.current?.contains(event.target as Node)) setExportOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [exportOpen]);

  useEffect(() => {
    if (!guideOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setGuideOpen(false);
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [guideOpen]);

  const commitBpm = useCallback((raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const next = Number.isFinite(parsed) ? Math.max(40, Math.min(240, parsed)) : 96;
    setBpm(next);
    setBpmText(String(next));
  }, []);

  const adjustBpm = useCallback((delta: number) => {
    setBpm((value) => {
      const next = Math.max(40, Math.min(240, value + delta));
      setBpmText(String(next));
      return next;
    });
  }, []);

  const stopPlayback = useCallback(() => {
    playbackRef.current?.stop();
    playbackRef.current = null;
    setIsPlaying(false);
    setActiveSourceId(null);
    activeRef.current = null;
  }, []);

  const stopSourcePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
    setSourcePlaying(false);
  }, []);

  useEffect(() => {
    stopPlayback();
  }, [bpm, timeSignature.beats, timeSignature.beatUnit, key.tonic, key.mode, rate, stopPlayback]);

  useEffect(() => {
    if (!source?.url) {
      setSourceProgress(0);
      setSourcePlaying(false);
      return;
    }
    setSourceProgress(0);
    setSourcePlaying(false);
    if (audioRef.current) {
      audioRef.current.load();
    }
  }, [source?.url]);

  useEffect(() => {
    return () => {
      playbackRef.current?.stop();
      audioRef.current?.pause();
    };
  }, []);

  const togglePlayback = useCallback(async () => {
    if (!score) return;
    if (isPlaying) {
      stopPlayback();
      return;
    }
    stopSourcePlayback();
    let handle: PlaybackHandle;
    try {
      handle = await playScore(score, {
        rate,
        metronome,
        onFrame: (elapsedSec, totalSec, sourceId) => {
          const now = performance.now();
          if (
            now - lastFrameRef.current > 55 ||
            sourceId !== activeRef.current ||
            elapsedSec >= totalSec
          ) {
            lastFrameRef.current = now;
            activeRef.current = sourceId;
            setActiveSourceId(sourceId);
            setPlayProgress(totalSec > 0 ? Math.min(1, elapsedSec / totalSec) : 0);
          }
        },
        onEnd: () => {
          setIsPlaying(false);
          setActiveSourceId(null);
          activeRef.current = null;
          setPlayProgress(1);
          playbackRef.current = null;
        },
      });
      playbackRef.current = handle;
      setIsPlaying(true);
    } catch {
      showToast('无法启动试听，请再点一次。', 'error');
    }
  }, [score, isPlaying, stopPlayback, stopSourcePlayback, rate, metronome, showToast]);

  const toggleSourcePlayback = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !source?.url) return;
    if (!audio.paused) {
      audio.pause();
      setSourcePlaying(false);
      return;
    }
    stopPlayback();
    try {
      if (audio.ended || audio.currentTime >= (audio.duration || 0) - 0.05) {
        audio.currentTime = 0;
        setSourceProgress(0);
      }
      await audio.play();
      setSourcePlaying(true);
    } catch {
      showToast('无法播放这段录音。', 'error');
    }
  }, [source?.url, stopPlayback, showToast]);

  const handleRecordClick = useCallback(async () => {
    if (status === 'recording') {
      stopRecording();
      return;
    }
    if (status === 'requesting' || status === 'analyzing') return;
    stopPlayback();
    stopSourcePlayback();
    setSourceProgress(0);
    await startRecording();
  }, [status, stopRecording, startRecording, stopPlayback, stopSourcePlayback]);

  const handleUpload = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (status === 'recording' || status === 'requesting' || status === 'analyzing') {
        showToast('请先结束当前录音或等待分析完成。', 'error');
        return;
      }
      stopPlayback();
      stopSourcePlayback();
      await uploadFile(file);
      if (fileInputRef.current) fileInputRef.current.value = '';
    },
    [status, uploadFile, stopPlayback, stopSourcePlayback, showToast],
  );

  const handleDemo = useCallback(async () => {
    stopPlayback();
    stopSourcePlayback();
    setView('staff');
    await loadDemo();
  }, [loadDemo, stopPlayback, stopSourcePlayback]);

  const handleSvgReady = useCallback((svg: SVGSVGElement | null) => {
    setScoreSvg(svg);
  }, []);

  const currentSvg = scoreSvg;

  const exportCurrent = useCallback(
    async (format: 'png' | 'svg' | 'midi' | 'print') => {
      setExportOpen(false);
      if (!score || !currentSvg) {
        showToast('还没有可以导出的乐谱。', 'error');
        return;
      }
      const base = safeFilename(title || 'vocal-score', format === 'midi' ? 'mid' : 'png');
      try {
        if (format === 'svg') {
          downloadSvg(currentSvg, base.replace(/\.png$/, '.svg'));
          showToast('SVG 已下载');
        } else if (format === 'png') {
          showToast('正在生成高清图片…');
          await downloadPng(currentSvg, base);
          showToast('PNG 已下载');
        } else if (format === 'midi') {
          downloadMidi(score, safeFilename(title || 'vocal-score', 'mid'));
          showToast('MIDI 已下载');
        } else {
          printSvg(currentSvg, title || '声谱');
        }
      } catch (exportError) {
        console.error(exportError);
        showToast('导出失败，请再试一次。', 'error');
      }
    },
    [score, currentSvg, title, showToast],
  );

  const statusText =
    status === 'recording'
      ? '正在录音'
      : status === 'requesting'
        ? '连接麦克风'
        : status === 'analyzing'
          ? '正在听写'
          : status === 'ready'
            ? '听写完成'
            : status === 'error'
              ? '需要重试'
              : '准备就绪';

  const waveformMode =
    status === 'recording'
      ? 'live'
      : status === 'analyzing'
        ? 'analyzing'
        : analysis
          ? 'ready'
          : 'idle';

  const confidence = analysis ? Math.round(Math.min(1, analysis.notes.reduce((sum, note) => sum + note.confidence, 0) / analysis.notes.length) * 100) : 0;
  const noteCount = analysis?.notes.length ?? 0;

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />

      <header className="site-header">
        <a className="brand" href="#top" aria-label="声谱 VocalScore 首页">
          <LogoMark size={38} />
          <span className="brand-text">
            <strong>声谱</strong>
            <em>VOCALSCORE</em>
          </span>
        </a>
        <p className="header-line">把随口哼唱的旋律，留在纸上。</p>
        <div className="header-actions">
          <span className="privacy-pill">
            <LockIcon size={13} />
            音频仅在本机处理
          </span>
          <button type="button" className="header-link" onClick={() => setGuideOpen(true)}>
            <InfoIcon size={16} />
            使用指南
          </button>
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow">
              <span className="eyebrow-line" />
              VOICE → SCORE
            </span>
            <h1>
              唱一句，<em>谱一页。</em>
            </h1>
          </div>
          <div className="hero-aside">
            <p>
              录下你的人声，声谱会听出音高、节拍和调性，把一段随口哼唱整理成干净的五线谱或简谱。
            </p>
            <span className="hero-note">
              <HeadphonesIcon size={15} />
              建议戴耳机、在安静环境里录
            </span>
          </div>
        </section>

        <div className="workspace">
          <aside
            className={`studio ${analysis ? 'has-score' : ''} ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(event) => {
              if (event.currentTarget === event.target) setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const file = event.dataTransfer.files?.[0];
              if (file) void handleUpload(file);
            }}
          >
            <div className="studio-head">
              <div>
                <span className="section-kicker">01 / RECORD</span>
                <h2>录音室</h2>
              </div>
              <span className={`status-pill status-${status}`}>
                <i />
                {statusText}
              </span>
            </div>

            <div className="record-stage">
              <div className={`record-orb ${status === 'recording' ? 'is-recording' : ''}`}>
                <span className="orb-ring ring-one" />
                <span className="orb-ring ring-two" />
                <span className="orb-ring ring-three" />
                <button
                  type="button"
                  className="record-button"
                  onClick={() => void handleRecordClick()}
                  disabled={status === 'requesting' || status === 'analyzing'}
                  aria-label={status === 'recording' ? '结束录音' : '开始录音'}
                >
                  {status === 'requesting' ? (
                    <span className="mini-loader" />
                  ) : status === 'recording' ? (
                    <StopIcon size={27} />
                  ) : (
                    <MicIcon size={30} />
                  )}
                </button>
              </div>
              <div className="record-readout">
                <span className="readout-label">
                  {status === 'recording' ? 'REC · 正在拾音' : analysis ? '上次录音' : '准备录音'}
                </span>
                <strong className="timer">
                  {formatTimer(status === 'recording' ? elapsed : analysis?.durationSec ?? 0)}
                </strong>
                <div className="level-row">
                  <span>输入电平</span>
                  <div className="level-track">
                    <span style={{ width: `${Math.round(level * 100)}%` }} />
                  </div>
                </div>
                <div className="pitch-readout">
                  <span className="pitch-note">{livePitch ? livePitch.name : '—'}</span>
                  <span className="pitch-detail">
                    {livePitch ? `${Math.round(livePitch.frequency)} Hz` : '等待人声'}
                  </span>
                  <span className={`cents ${livePitch && Math.abs(livePitch.cents) < 12 ? 'in-tune' : ''}`}>
                    {livePitch ? `${livePitch.cents > 0 ? '+' : ''}${Math.round(livePitch.cents)}¢` : '实时音高'}
                  </span>
                </div>
              </div>
            </div>

            <div className="wave-shell">
              <Waveform
                mode={waveformMode}
                analyser={analyser}
                waveform={analysis?.waveform}
                pitchTrack={analysis?.pitchTrack}
                duration={source?.durationSec ?? analysis?.durationSec}
                progress={sourcePlaying ? sourceProgress : 0}
              />
              {source?.url && (
                <button
                  type="button"
                  className="wave-play"
                  onClick={() => void toggleSourcePlayback()}
                  aria-label={sourcePlaying ? '暂停原声' : '播放原声'}
                >
                  {sourcePlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
                </button>
              )}
              {status === 'recording' && <span className="rec-badge">REC</span>}
            </div>

            <div className="capture-actions">
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => fileInputRef.current?.click()}
                disabled={status === 'recording' || status === 'analyzing'}
              >
                <UploadIcon size={16} />
                上传音频
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => void handleDemo()}
                disabled={status === 'recording' || status === 'analyzing'}
              >
                <SparkIcon size={16} />
                试试示例
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac"
                className="visually-hidden"
                onChange={(event) => void handleUpload(event.target.files?.[0])}
              />
            </div>

            <p className="capture-hint">
              {status === 'recording'
                ? '再次点击停止 · 最长 60 秒 · 单声部哼唱效果最好'
                : dragging
                  ? '松开即可导入这段音频'
                  : '点击麦克风开始，或把音频拖进这张卡片'}
            </p>

            {error && (
              <div className="error-box" role="alert">
                <InfoIcon size={16} />
                <p>{error}</p>
                <button type="button" onClick={() => fileInputRef.current?.click()}>
                  改上传音频
                </button>
              </div>
            )}

            {analysis && score && (
              <div className="take">
                <div className="take-head">
                  <span className="section-kicker">TAKE NOTES</span>
                  <span className="take-confidence">
                    音高置信度 <strong>{confidence}%</strong>
                  </span>
                </div>
                <label className="title-field">
                  <span>曲名</span>
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="给这段旋律起个名字"
                    maxLength={40}
                  />
                </label>
                <div className="metrics">
                  <div className="metric">
                    <span>速度</span>
                    <strong>
                      {score.bpm}
                      <small>BPM</small>
                    </strong>
                  </div>
                  <div className="metric">
                    <span>调性</span>
                    <strong className="metric-key">{getKeyInfo(score.key).display}</strong>
                  </div>
                  <div className="metric">
                    <span>拍号</span>
                    <strong>
                      {score.timeSignature.beats}
                      <small>/{score.timeSignature.beatUnit}</small>
                    </strong>
                  </div>
                  <div className="metric">
                    <span>音符</span>
                    <strong>
                      {noteCount}
                      <small>个</small>
                    </strong>
                  </div>
                </div>
                <div className="take-line">
                  <span>音域 {midiToName(score.range.low, keyInfo.sharps < 0)} – {midiToName(score.range.high, keyInfo.sharps < 0)}</span>
                  <span>·</span>
                  <span>{analysis.notes.length ? `${formatTime(analysis.voicedSec)} 有效人声` : '—'}</span>
                </div>

                {analysis.warnings.length > 0 && (
                  <div className="warnings">
                    {analysis.warnings.slice(0, 2).map((warning) => (
                      <p key={warning}>{warning}</p>
                    ))}
                  </div>
                )}

                {source?.url && (
                  <div className="source-player">
                    <audio
                      ref={audioRef}
                      src={source.url}
                      preload="metadata"
                      onTimeUpdate={(event) => {
                        const audio = event.currentTarget;
                        setSourceProgress(audio.duration ? audio.currentTime / audio.duration : 0);
                      }}
                      onEnded={() => {
                        setSourcePlaying(false);
                        setSourceProgress(1);
                      }}
                    />
                    <button
                      type="button"
                      className="source-play"
                      onClick={() => void toggleSourcePlayback()}
                      aria-label={sourcePlaying ? '暂停原声' : '播放原声'}
                    >
                      {sourcePlaying ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                    </button>
                    <div className="source-info">
                      <span>原声 · {source.name}</span>
                      <div className="source-progress">
                        <span style={{ width: `${Math.round(sourceProgress * 100)}%` }} />
                      </div>
                    </div>
                    <span className="source-duration">
                      {formatTime(Math.round((source.durationSec * sourceProgress) || 0))} / {formatTime(source.durationSec)}
                    </span>
                  </div>
                )}
              </div>
            )}
          </aside>

          <section className="score-panel">
            <div className="score-toolbar">
              <div className="score-toolbar-top">
                <div className="score-heading">
                  <span className="section-kicker">02 / NOTATE</span>
                  <h2>谱面</h2>
                  <span className="score-tag">{score ? '自动听写' : '等待录音'}</span>
                </div>

                <div className="toolbar-actions">
                  <div className="segmented" role="tablist" aria-label="选择谱式">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view === 'staff'}
                      className={view === 'staff' ? 'is-active' : ''}
                      onClick={() => setView('staff')}
                    >
                      五线谱
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view === 'jianpu'}
                      className={view === 'jianpu' ? 'is-active' : ''}
                      onClick={() => setView('jianpu')}
                    >
                      简谱
                    </button>
                  </div>

                  <div className="menu-wrap" ref={exportRef}>
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setExportOpen((open) => !open)}
                      disabled={!score}
                      aria-expanded={exportOpen}
                    >
                      <DownloadIcon size={16} />
                      导出
                      <ChevronDownIcon size={14} />
                    </button>
                    {exportOpen && (
                      <div className="export-menu" role="menu">
                        <button type="button" onClick={() => void exportCurrent('png')} role="menuitem">
                          <span>PNG 图片</span>
                          <small>高清 2×</small>
                        </button>
                        <button type="button" onClick={() => void exportCurrent('svg')} role="menuitem">
                          <span>SVG 矢量</span>
                          <small>可无限放大</small>
                        </button>
                        <button type="button" onClick={() => void exportCurrent('midi')} role="menuitem">
                          <span>MIDI 文件</span>
                          <small>用于编曲软件</small>
                        </button>
                        <div className="menu-separator" />
                        <button type="button" onClick={() => void exportCurrent('print')} role="menuitem">
                          <span>打印 / PDF</span>
                          <small>浏览器打印</small>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {score && (
                <div className="score-options">
                  <label className="option-field">
                    <span>调号</span>
                    <select
                      value={keyValue(key)}
                      title="改变谱面的调号与音名拼写，不改变实际音高"
                      onChange={(event) => setKey(parseKey(event.target.value))}
                    >
                      <optgroup label="大调">
                        {KEY_OPTIONS.filter((option) => option.mode === 'major').map((option) => (
                          <option key={keyValue(option)} value={keyValue(option)}>
                            {getKeyInfo(option).display}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="小调">
                        {KEY_OPTIONS.filter((option) => option.mode === 'minor').map((option) => (
                          <option key={keyValue(option)} value={keyValue(option)}>
                            {getKeyInfo(option).display}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>

                  <div className="option-field bpm-field">
                    <span>速度</span>
                    <div className="bpm-stepper">
                      <button type="button" aria-label="降低速度" onClick={() => adjustBpm(-1)}>
                        −
                      </button>
                      <input
                        type="number"
                        min={40}
                        max={240}
                        value={bpmText}
                        inputMode="numeric"
                        onChange={(event) => {
                          const raw = event.target.value;
                          setBpmText(raw);
                          const parsed = Number.parseInt(raw, 10);
                          if (Number.isFinite(parsed) && parsed >= 40 && parsed <= 240) {
                            setBpm(parsed);
                          }
                        }}
                        onBlur={(event) => commitBpm(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        onFocus={(event) => event.currentTarget.select()}
                        aria-label="每分钟拍数"
                      />
                      <span className="bpm-unit">BPM</span>
                      <button type="button" aria-label="提高速度" onClick={() => adjustBpm(1)}>
                        +
                      </button>
                    </div>
                  </div>

                  <label className="option-field">
                    <span>拍号</span>
                    <select
                      value={`${timeSignature.beats}/${timeSignature.beatUnit}`}
                      onChange={(event) => {
                        const [beats, beatUnit] = event.target.value.split('/').map(Number);
                        setTimeSignature({ beats, beatUnit: beatUnit as 4 | 8 });
                      }}
                    >
                      <option value="4/4">4 / 4</option>
                      <option value="3/4">3 / 4</option>
                      <option value="2/4">2 / 4</option>
                      <option value="6/8">6 / 8</option>
                    </select>
                  </label>

                  {view === 'staff' && (
                    <label className="switch-field">
                      <input
                        type="checkbox"
                        checked={showNoteNames}
                        onChange={(event) => setShowNoteNames(event.target.checked)}
                      />
                      <span className="switch-track" aria-hidden="true">
                        <span />
                      </span>
                      <span className="switch-label">
                        <MusicIcon size={14} />
                        音名
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>

            <ScorePaper
              score={score}
              view={view}
              showNoteNames={showNoteNames}
              activeSourceId={activeSourceId}
              analyzing={status === 'analyzing'}
              analysisProgress={progress}
              onSvgReady={handleSvgReady}
              onExample={() => void handleDemo()}
              onGuide={() => setGuideOpen(true)}
            />

            <div className={`transport ${!score ? 'is-disabled' : ''}`}>
              <button
                type="button"
                className="transport-play"
                onClick={() => void togglePlayback()}
                disabled={!score}
                aria-label={isPlaying ? '停止乐谱试听' : '播放乐谱试听'}
              >
                {isPlaying ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
              </button>
              <div className="transport-main">
                <div className="transport-meta">
                  <span>{isPlaying ? '乐谱试听中' : '乐谱试听'}</span>
                  <span className="transport-time">
                    {formatTime(playProgress * duration)} / {formatTime(duration)}
                  </span>
                </div>
                <div className="transport-track" aria-hidden="true">
                  <span style={{ width: `${Math.round(playProgress * 100)}%` }} />
                </div>
              </div>
              <div className="transport-options">
                <button
                  type="button"
                  className={`icon-toggle ${metronome ? 'is-on' : ''}`}
                  onClick={() => setMetronome((value) => !value)}
                  aria-pressed={metronome}
                  title="节拍器"
                >
                  <MetronomeIcon size={17} />
                </button>
                <label className="rate-select">
                  <SlidersIcon size={14} />
                  <select value={rate} onChange={(event) => setRate(Number(event.target.value))}>
                    <option value={0.75}>0.75×</option>
                    <option value={1}>1.0×</option>
                    <option value={1.25}>1.25×</option>
                    <option value={1.5}>1.5×</option>
                  </select>
                </label>
              </div>
            </div>
          </section>
        </div>

        <section className="method">
          <div className="method-intro">
            <span className="section-kicker">HOW IT LISTENS</span>
            <h2>
              把“感觉”拆成
              <br />
              可以编辑的音符。
            </h2>
            <p>没有云端上传，也没有黑箱模型。每一帧声音都在这台设备上被测量、整理和排版。</p>
          </div>
          <div className="method-grid">
            <article>
              <span className="method-index">01</span>
              <div className="method-icon">
                <MicIcon size={19} />
              </div>
              <h3>音高追踪</h3>
              <p>YIN 基频检测逐帧读取人声，平滑处理后按半音归整，保留你真正唱出的音。</p>
            </article>
            <article>
              <span className="method-index">02</span>
              <div className="method-icon">
                <MetronomeIcon size={19} />
              </div>
              <h3>节奏量化</h3>
              <p>从起音能量和音高变化中估计速度，再把音符对齐到十六分音符网格与小节线。</p>
            </article>
            <article>
              <span className="method-index">03</span>
              <div className="method-icon">
                <MusicIcon size={19} />
              </div>
              <h3>双谱排版</h3>
              <p>同一份旋律模型可切换五线谱与简谱，自动处理调号、临时记号、连音线和跨小节延音。</p>
            </article>
          </div>
        </section>

        <footer className="site-footer">
          <div className="footer-brand">
            <LogoMark size={28} />
            <span>声谱 VOCALSCORE</span>
          </div>
          <p>唱出来的旋律，也值得被认真写下来。</p>
          <span className="footer-privacy">
            <LockIcon size={13} />
            本地处理 · 不上传音频
          </span>
        </footer>
      </main>

      {toast && (
        <div className={`toast ${toast.tone === 'error' ? 'is-error' : ''}`} role="status">
          <span />
          {toast.message}
        </div>
      )}

      {guideOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="使用指南">
          <div className="guide-modal">
            <button type="button" className="modal-close" onClick={() => setGuideOpen(false)} aria-label="关闭">
              <CloseIcon size={19} />
            </button>
            <span className="section-kicker">QUICK GUIDE</span>
            <h2>第一次用？跟着这三步。</h2>
            <div className="guide-steps">
              <div>
                <span>01</span>
                <strong>找一个安静的位置</strong>
                <p>麦克风离嘴 15–25 cm，先试唱一句，让输入电平落在中段。戴耳机能减少伴奏或扬声器的串音。</p>
              </div>
              <div>
                <span>02</span>
                <strong>一次只唱一条旋律</strong>
                <p>用“啦”“啊”或直接唱歌词都可以，但不要同时唱和声。长音、停顿和换气都会被保留成时值。</p>
              </div>
              <div>
                <span>03</span>
                <strong>在谱面上做最后调整</strong>
                <p>识别不是修音。速度、调号、拍号都可以改；五线谱和简谱共用同一个旋律模型，随时切换。</p>
              </div>
            </div>
            <div className="guide-tip">
              <SparkIcon size={17} />
              <p>
                想先看看效果？在录音室里点“试试示例”，会载入一段原创合成人声，并走完整个识别流程。
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setGuideOpen(false)}>
              开始录音
              <ArrowIcon size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
