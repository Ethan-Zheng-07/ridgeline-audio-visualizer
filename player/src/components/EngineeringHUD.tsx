import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getActiveLyricIndex } from '../audio/lyrics';
import type { AudioAnalysisFrame, LyricLine, PeakCallout3D } from '../types/audio';

interface EngineeringHUDProps {
  frame: AudioAnalysisFrame;
  callouts: PeakCallout3D[];
  lyrics?: LyricLine[];
  lyricsEnabled?: boolean;
  hideRightCard?: boolean;
  onSeekLyric?: (timeSec: number) => void;
}

interface ScrollingLyricsPanelProps {
  lyrics: LyricLine[];
  activeIdx: number;
  onSeekLyric?: (timeSec: number) => void;
}

const ScrollingLyricsPanel: React.FC<ScrollingLyricsPanelProps> = React.memo(
  ({ lyrics, activeIdx, onSeekLyric }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [offsetY, setOffsetY] = useState(0);

    const recalcOffset = () => {
      const container = containerRef.current;
      if (!container) return;
      const containerH = container.clientHeight;
      if (containerH <= 0) return;
      const anchorRatio = 0.42;
      const targetIdx = activeIdx >= 0 ? activeIdx : 0;
      const el = lineRefs.current[targetIdx];
      if (!el) {
        setOffsetY(Math.round(containerH * anchorRatio));
        return;
      }
      const lineCenter = el.offsetTop + el.offsetHeight * 0.5;
      setOffsetY(Math.round(containerH * anchorRatio - lineCenter));
    };

    useLayoutEffect(() => {
      recalcOffset();
    }, [activeIdx, lyrics]);

    useEffect(() => {
      const onResize = () => recalcOffset();
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, [activeIdx, lyrics]);

    return (
      <div
        ref={containerRef}
        className="pointer-events-none absolute bottom-[15%] left-7 top-[25%] w-[310px] overflow-hidden sm:left-10 sm:w-[390px] lg:w-[430px]"
        style={{
          maskImage:
            'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.8) 15%, black 27%, black 73%, rgba(0,0,0,0.8) 85%, transparent 100%)',
          WebkitMaskImage:
            'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.8) 15%, black 27%, black 73%, rgba(0,0,0,0.8) 85%, transparent 100%)',
        }}
      >
        <div
          className="flex flex-col gap-3.5 will-change-transform"
          style={{
            transform: `translate3d(0, ${offsetY}px, 0)`,
            transition: 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {lyrics.map((line, idx) => {
            const isActive = idx === activeIdx;
            const dist = activeIdx >= 0 ? Math.abs(idx - activeIdx) : idx;
            const isNear = dist === 1;
            const isPast = activeIdx >= 0 && idx < activeIdx;

            return (
              <button
                key={`${line.time}-${idx}`}
                type="button"
                ref={(node) => {
                  lineRefs.current[idx] = node;
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSeekLyric?.(line.time);
                }}
                className={`pointer-events-auto relative block w-full text-left transition-all duration-300 ${
                  isActive
                    ? 'pl-3.5 opacity-100'
                    : isNear
                      ? 'pl-3.5 opacity-75 hover:opacity-95'
                      : isPast
                        ? 'pl-3.5 opacity-40 hover:opacity-80'
                        : 'pl-3.5 opacity-48 hover:opacity-85'
                }`}
              >
                <span
                  className={`absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full transition-all duration-300 ${
                    isActive
                      ? 'bg-[#ebd07b] opacity-100 shadow-[0_0_10px_rgba(235,208,123,0.9)]'
                      : 'bg-white/15 opacity-0'
                  }`}
                />
                <div
                  className={`leading-snug tracking-[0.02em] transition-all duration-300 ${
                    isActive
                      ? 'text-[18px] font-semibold text-[#fbf5e6] sm:text-[20px]'
                      : isNear
                        ? 'text-[14.5px] font-normal text-white/62 sm:text-[15.5px]'
                        : 'text-[13.5px] font-normal text-white/38 sm:text-[14.5px]'
                  }`}
                  style={{
                    textShadow: isActive
                      ? '0 2px 16px rgba(4, 7, 13, 0.96), 0 0 22px rgba(235, 208, 123, 0.3)'
                      : '0 1px 10px rgba(4, 7, 13, 0.92)',
                  }}
                >
                  {line.text}
                </div>
                {line.translation && (
                  <div
                    className={`mt-1 leading-snug transition-all duration-300 ${
                      isActive
                        ? 'text-[12.5px] text-[#e7ca77]/90 sm:text-[13.5px]'
                        : 'text-[11px] text-white/32 sm:text-[11.5px]'
                    }`}
                    style={{ textShadow: '0 1px 10px rgba(4, 7, 13, 0.92)' }}
                  >
                    {line.translation}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
);
ScrollingLyricsPanel.displayName = 'ScrollingLyricsPanel';

const PROB_ROWS: Array<{
  key: keyof AudioAnalysisFrame['events'];
  label: string;
}> = [
  { key: 'kick', label: 'kick_35-130Hz' },
  { key: 'snare', label: 'snare_220-1k8' },
  { key: 'hihat', label: 'hihat_4k5+' },
  { key: 'harmonicF0', label: 'harmonic_f0' },
  { key: 'subImpact', label: 'sub_impact' },
];

export const EngineeringHUD: React.FC<EngineeringHUDProps> = ({
  frame,
  callouts,
  lyrics = [],
  lyricsEnabled = true,
  hideRightCard = false,
  onSeekLyric,
}) => {
  // HUD reveals cleanly at Frame 24 pre-glow (t=0.80s) with ZERO CSS transition lag on paused seeks!
  const hudVisibleOpacity =
    frame.stageId === 'S00_SEED' && frame.ignitionTime < 0
      ? (frame.preGlow ?? 0) > 0.01
        ? 1
        : 0
      : 1;

  const kickActive = frame.kickPulse > 0.24 || frame.events.kick > 0.55;
  const snareActive = frame.snarePulse > 0.22 || frame.events.snare > 0.52;
  const subActive = frame.subImpactPulse > 0.24 || frame.events.subImpact > 0.58;

  const hasPitch = frame.noteName !== '--' && frame.frequencyHz > 0;
  const centsClamped = hasPitch ? Math.max(-50, Math.min(50, frame.centsOffset)) : 0;
  const centsPercent = 50 + (centsClamped / 50) * 44;
  const centsText = hasPitch ? `${centsClamped >= 0 ? '+' : ''}${centsClamped.toFixed(1)}¢` : '--';

  const cardOpacity =
    (frame.listeningCardOpacity !== undefined
      ? frame.listeningCardOpacity
      : frame.listeningCardVisible
        ? 1
        : 0) * (hideRightCard ? 0 : 1);

  const showLyrics = lyricsEnabled && lyrics.length > 0;
  const activeLyricIdx = showLyrics ? getActiveLyricIndex(lyrics, frame.currentTime) : -1;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20"
      style={{ opacity: hudVisibleOpacity }}
    >
      {/* 3D-Projected 45° Peak Note Callouts (D4 / D5 / A5 / E5 / F5 / G5) */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {callouts.map((c) => {
          const dir = c.align === 'right' ? 1 : -1;
          const elbowX = c.screenX + dir * 20;
          const elbowY = c.screenY - 24;
          const endX = elbowX + dir * 74;
          const textX = dir > 0 ? elbowX + 6 : endX + 2;
          return (
            <g key={c.id} style={{ opacity: c.opacity }}>
              <circle
                cx={c.screenX}
                cy={c.screenY}
                r={2.5}
                fill="#fff6d6"
                stroke="#ebd07b"
                strokeWidth={1}
              />
              <polyline
                points={`${c.screenX},${c.screenY} ${elbowX},${elbowY} ${endX},${elbowY}`}
                fill="none"
                stroke="rgba(220, 228, 240, 0.65)"
                strokeWidth={1}
              />
              <text
                x={textX}
                y={elbowY - 6}
                fill="#f4f7fc"
                fontSize="16"
                fontWeight="800"
                fontFamily="'Barlow Condensed', sans-serif"
                letterSpacing="0.04em"
                style={{ filter: 'drop-shadow(0 1px 6px rgba(0,0,0,0.9))' }}
              >
                {c.note}
              </text>
              <text
                x={textX}
                y={elbowY + 12}
                fill="rgba(186, 198, 214, 0.82)"
                fontSize="9.5"
                fontFamily="'JetBrains Mono', monospace"
                style={{ filter: 'drop-shadow(0 1px 4px rgba(0,0,0,0.9))' }}
              >
                {c.hzText}
              </text>
            </g>
          );
        })}
      </svg>

      {/* ==================== TOP-LEFT: TELEMETRY & DRUM IMPACTS (0 SHAKE) ==================== */}
      <div className="hud-tl absolute left-7 top-6 sm:left-10 sm:top-8">
        {/* Eyebrow status line */}
        <div className="font-mono-tech mb-1.5 flex items-center gap-2 text-[10px] tracking-[0.14em] text-[#a9b3c1]/85">
          <span
            className="inline-block h-1.5 w-1.5 rounded-full bg-[#ebd07b]"
            style={{ boxShadow: '0 0 8px rgba(235, 208, 123, 0.85)' }}
          />
          <span>{frame.actLabel}</span>
          <span className="text-[#ebd07b]/40">//</span>
          <span>T={frame.displayT.toFixed(2)}s</span>
          <span className="text-[#ebd07b]/40">//</span>
          <span>CHORD {frame.chordName}</span>
        </div>

        {/* Main Note Name + Frequency + Pitch Scale */}
        <div className="flex items-end gap-4">
          <div
            className="font-display text-[68px] font-extrabold leading-[0.84] tracking-tight text-[#ebd07b] sm:text-[80px]"
            style={{ textShadow: '0 0 28px rgba(235, 208, 123, 0.34)' }}
          >
            {frame.noteName}
          </div>

          <div className="mb-1 flex flex-col gap-1.5">
            {/* Top rule with PITCH.F0 */}
            <div className="flex items-center gap-2">
              <div className="h-[1px] w-36 bg-gradient-to-r from-white/25 to-white/10" />
              <span className="font-mono-tech text-[8.5px] tracking-widest text-white/40">
                PITCH.F0
              </span>
            </div>

            {/* Frequency readout */}
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-[28px] font-bold leading-none tracking-wide text-[#eef3fa]">
                {hasPitch ? frame.frequencyHz.toFixed(1) : '--.-'}
              </span>
              <span className="font-mono-tech text-[11px] text-white/55">Hz</span>
            </div>

            {/* Cents baseline gauge */}
            <div className="flex items-center gap-2">
              <div className="relative h-[1px] w-24 bg-white/22">
                <div
                  className="absolute top-1/2 h-2.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-[1px] bg-[#ebd07b]"
                  style={{
                    left: `${centsPercent}%`,
                    opacity: hasPitch ? 1 : 0.3,
                    boxShadow: hasPitch ? '0 0 8px rgba(235, 208, 123, 0.85)' : 'none',
                  }}
                />
              </div>
              <span className="font-mono-tech text-[9.5px] text-[#ebd07b]/85">{centsText}</span>
              <span className="font-mono-tech ml-2 text-[8.5px] tracking-widest text-white/38">
                BASELINE
              </span>
            </div>
          </div>
        </div>

        {/* KICK · SNARE · SUB IMPACT hollow-to-solid millisecond flash strip */}
        <div className="mt-3 flex items-center gap-4 text-[21px] sm:text-[23px]">
          <div className="flex flex-col items-start">
            <span className={`hud-impact-word ${kickActive ? 'hud-impact-lit' : 'hud-impact-hollow'}`}>
              KICK
            </span>
            <div
              className="mt-1 h-[2px] w-full"
              style={{
                background: kickActive ? '#ebd07b' : 'rgba(235, 208, 123, 0.16)',
                boxShadow: kickActive ? '0 0 10px rgba(235, 208, 123, 0.85)' : 'none',
                transform: `scaleX(${kickActive ? 1 : 0.25})`,
                transformOrigin: 'left',
              }}
            />
          </div>

          <div className="flex flex-col items-start">
            <span className={`hud-impact-word ${snareActive ? 'hud-impact-lit' : 'hud-impact-hollow'}`}>
              SNARE
            </span>
            <div
              className="mt-1 h-[2px] w-full"
              style={{
                background: snareActive ? '#ebd07b' : 'rgba(235, 208, 123, 0.16)',
                boxShadow: snareActive ? '0 0 10px rgba(235, 208, 123, 0.85)' : 'none',
                transform: `scaleX(${snareActive ? 1 : 0.25})`,
                transformOrigin: 'left',
              }}
            />
          </div>

          <div className="flex flex-col items-start">
            <span className={`hud-impact-word ${subActive ? 'hud-impact-lit' : 'hud-impact-hollow'}`}>
              SUB IMPACT
            </span>
            <div
              className="mt-1 h-[2px] w-full"
              style={{
                background: subActive ? '#ebd07b' : 'rgba(235, 208, 123, 0.16)',
                boxShadow: subActive ? '0 0 10px rgba(235, 208, 123, 0.85)' : 'none',
                transform: `scaleX(${subActive ? 1 : 0.2})`,
                transformOrigin: 'left',
              }}
            />
          </div>
        </div>
      </div>

      {/* ==================== TOP-RIGHT: EVENT PROBABILITY CLASSIFIER ==================== */}
      <div className="hud-tr absolute right-7 top-6 hidden w-[256px] border border-white/15 bg-[#090d14]/62 px-3.5 py-2.5 backdrop-blur-md md:block sm:right-10 sm:top-8">
        <div className="font-mono-tech mb-2 border-b border-white/10 pb-1.5 text-[9.5px] tracking-wide text-white/48">
          p( event | audio_frame )
        </div>
        <div className="flex flex-col gap-1.5">
          {PROB_ROWS.map((row) => {
            const val = frame.events[row.key];
            const isDom = frame.dominantEvent === row.key;
            return (
              <div
                key={row.key}
                className="font-mono-tech flex items-center justify-between gap-2 text-[10.5px]"
              >
                <div
                  className={`flex w-[108px] items-center gap-1 truncate ${
                    isDom ? 'font-semibold text-[#ebd07b]' : 'text-white/70'
                  }`}
                >
                  <span className="w-2 text-[9px] text-[#ebd07b]">{isDom ? '▸' : ''}</span>
                  <span>{row.label}</span>
                </div>
                <div className="h-[5px] flex-1 overflow-hidden bg-white/10">
                  <div
                    className="h-full"
                    style={{
                      width: `${Math.max(2, Math.round(val * 100))}%`,
                      backgroundColor: isDom ? '#ebd07b' : '#7b8798',
                      boxShadow: isDom ? '0 0 10px rgba(235, 208, 123, 0.75)' : 'none',
                    }}
                  />
                </div>
                <span
                  className={`w-8 text-right text-[10px] ${
                    isDom ? 'text-[#ebd07b]' : 'text-white/50'
                  }`}
                >
                  {val.toFixed(2)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ==================== LEFT-MIDDLE: FLOATING SYNCED SCROLLING LYRICS ==================== */}
      {showLyrics && (
        <ScrollingLyricsPanel
          lyrics={lyrics}
          activeIdx={activeLyricIdx}
          onSeekLyric={onSeekLyric}
        />
      )}

      {/* ==================== RIGHT-MIDDLE: GALLERY EDITORIAL LISTENING CARD ==================== */}
      {/* Aligned with right HUD column (top-right classifier & bottom-right title block) */}
      <div
        className="hud-card absolute bottom-[18%] right-7 w-[256px] sm:right-10 md:w-[268px]"
        style={{
          opacity: cardOpacity,
          pointerEvents: 'none',
        }}
      >
        <div
          className="relative border-l border-[#ebd07b]/38 py-2 pl-3.5 pr-3"
          style={{
            background:
              'linear-gradient(90deg, rgba(6, 10, 18, 0.56) 0%, rgba(6, 10, 18, 0.30) 70%, rgba(6, 10, 18, 0.04) 100%)',
          }}
        >
          <div
            className="font-mono-tech mb-2 text-[9px] tracking-[0.16em] text-white/58"
            style={{ textShadow: '0 1px 8px rgba(0,0,0,0.95)' }}
          >
            {frame.listeningCardTitle}
          </div>

          <div className="flex flex-col gap-2.5">
            {frame.listeningItems.map((item) => {
              const itemOp = item.opacity !== undefined ? item.opacity : item.visible ? 1 : 0;
              return (
                <div
                  key={item.id}
                  className="relative"
                  style={{ opacity: itemOp }}
                >
                  {/* Tiny hairline tick on vertical rule */}
                  <span className="absolute -left-[15px] top-[8px] h-[1px] w-2 bg-[#ebd07b]/50" />
                  <div
                    className="text-[15.5px] font-bold leading-snug tracking-wide text-[#f6f8fc]"
                    style={{ textShadow: '0 2px 14px rgba(0,0,0,0.95)' }}
                  >
                    {item.headline}
                  </div>
                  <div
                    className="font-mono-tech mt-0.5 text-[9.5px] tracking-wider text-[#dfb963]"
                    style={{ textShadow: '0 1px 10px rgba(0,0,0,0.95)' }}
                  >
                    {item.subline}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ==================== BOTTOM-LEFT: MINI 28-BAND SPECTRAL BARS ==================== */}
      <div className="hud-bl absolute bottom-7 left-7 sm:bottom-8 sm:left-10">
        <div className="flex h-[42px] items-end gap-[3.5px] border-b border-[#ebd07b]/25 pb-[2px]">
          {Array.from({ length: 28 }).map((_, idx) => {
            const v = frame.spectralBands[idx] || 0;
            const h = Math.max(2, Math.round(v * 38));
            return (
              <div
                key={idx}
                className="w-[2.5px] rounded-t-[1px]"
                style={{
                  height: `${h}px`,
                  background:
                    v > 0.55
                      ? 'linear-gradient(to top, #c79a43, #fff1c2)'
                      : 'linear-gradient(to top, rgba(199,154,67,0.45), rgba(235,208,123,0.9))',
                }}
              />
            );
          })}
        </div>
        <div className="font-mono-tech mt-1.5 text-[9px] tracking-[0.11em] text-white/48">
          SPECTRAL BANDS · CENTROID {frame.spectralCentroidHz} Hz · RMS {frame.rmsDb.toFixed(1)} dB
        </div>
      </div>

      {/* ==================== BOTTOM-RIGHT: CAD ENGINEERING TITLE BLOCK ==================== */}
      <div className="font-mono-tech hud-br absolute bottom-7 right-7 hidden w-[268px] border border-[#ebd07b]/42 bg-[#080b11]/72 text-[9.5px] backdrop-blur-md sm:bottom-8 sm:right-10 md:block">
        {/* Row 1: TITLE */}
        <div className="flex items-center border-b border-[#ebd07b]/25 px-2.5 py-1.5">
          <span className="w-12 text-white/48">TITLE</span>
          <span className="truncate font-medium tracking-wider text-[#ebd07b]/95">
            {frame.stageTitle}
          </span>
        </div>
        {/* Row 2: BPM | BAR */}
        <div className="grid grid-cols-2 border-b border-[#ebd07b]/25">
          <div className="flex items-center border-r border-[#ebd07b]/25 px-2.5 py-1.5">
            <span className="w-10 text-white/48">BPM</span>
            <span className="text-[#eef2f8]">{frame.bpm.toFixed(1)}</span>
          </div>
          <div className="flex items-center px-2.5 py-1.5">
            <span className="w-10 text-white/48">BAR</span>
            <span className="text-[#eef2f8]">{frame.barFloat}</span>
          </div>
        </div>
        {/* Row 3: NOTE | FRAME */}
        <div className="grid grid-cols-2">
          <div className="flex items-center border-r border-[#ebd07b]/25 px-2.5 py-1.5">
            <span className="w-10 text-white/48">NOTE</span>
            <span className="text-[#eef2f8]">
              {frame.noteName} ({frame.chordName})
            </span>
          </div>
          <div className="flex items-center px-2.5 py-1.5">
            <span className="w-11 text-white/48">FRAME</span>
            <span className="text-white/75">
              {String(frame.frameIndex % 10000).padStart(4, '0')} / 60fps
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
