import { useRef } from 'react';
import {
  Combine,
  Copy,
  Layers,
  Move,
  PictureInPicture2,
  RotateCcw,
  Scissors,
  Smile,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { EditClipSegment, EditStudioProject } from '../types/studio';
import { computeClipOutputDurationSec } from '../utils/editStudioEngine';
import type { EditStudioFilterPlan } from '../utils/editStudioEngine';

export interface EditStudioTimelineProps {
  isAr: boolean;
  project: EditStudioProject;
  selectedClip: EditClipSegment | undefined;
  totalDurationSec: number;
  playheadSec: number;
  timelineZoom: number;
  filterPlan: EditStudioFilterPlan;
  onChangeTimelineZoom: (nextZoom: number) => void;
  onSeekPlayhead: (nextSec: number) => void;
  onSelectClip: (clipId: string) => void;
  onSplitClip: () => void;
  onMergeClip: (clipId: string) => void;
  onToggleReverse: (clipId: string) => void;
  onDuplicateClip: (clipId: string) => void;
  onReorderClip: (clipId: string, dir: 'left' | 'right') => void;
  onDeleteClip: (clipId: string) => void;
  onOpenPipTool: (pipId?: string) => void;
  onOpenTextTool: () => void;
  onOpenMotionAtTime: (timeSec: number) => void;
}

export function EditStudioTimeline({
  isAr,
  project,
  selectedClip,
  totalDurationSec,
  playheadSec,
  timelineZoom,
  filterPlan,
  onChangeTimelineZoom,
  onSeekPlayhead,
  onSelectClip,
  onSplitClip,
  onMergeClip,
  onToggleReverse,
  onDuplicateClip,
  onReorderClip,
  onDeleteClip,
  onOpenPipTool,
  onOpenTextTool,
  onOpenMotionAtTime,
}: EditStudioTimelineProps) {
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(timelineZoom);

  const pxPerSec = 48 * timelineZoom;
  const trackMinWidthPx = Math.max(320, Math.round(Math.max(totalDurationSec, 2) * pxPerSec));
  const playheadLeftPx = Math.max(0, Math.min(trackMinWidthPx, Math.round(playheadSec * pxPerSec)));

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = timelineZoom;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current && pinchStartDistRef.current > 10) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchStartDistRef.current;
      const clamped = Math.max(0.5, Math.min(3.0, Number((pinchStartZoomRef.current * ratio).toFixed(2))));
      onChangeTimelineZoom(clamped);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStartDistRef.current = null;
    }
  };

  const handleRulerSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const ratio = rect.width > 0 ? relX / rect.width : 0;
    const nextSec = Number((ratio * totalDurationSec).toFixed(2));
    onSeekPlayhead(Math.max(0, Math.min(totalDurationSec, nextSec)));
  };

  const textAndStickerItems = [
    ...project.overlays.map((ov) => ({
      id: ov.id,
      kind: 'text' as const,
      label: ov.text,
      startSec: ov.startSec,
      endSec: ov.endSec,
    })),
    ...project.stickers.map((stk) => ({
      id: stk.id,
      kind: 'sticker' as const,
      label: `${stk.emojiOrBadge} ${stk.label || ''}`.trim(),
      startSec: stk.startSec,
      endSec: stk.endSec,
    })),
  ];

  const rulerStepSec = timelineZoom >= 1.75 ? 0.5 : 1;
  const rulerMarks: number[] = [];
  for (let s = 0; s <= Math.ceil(totalDurationSec); s += rulerStepSec) {
    rulerMarks.push(Number(s.toFixed(1)));
  }

  return (
    <div className="space-y-2">
      {/* Compact Header & Zoom */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
          <Layers className="h-3.5 w-3.5 text-amber-400 shrink-0" />
          <span>{isAr ? 'الخط الزمني' : 'Timeline'}</span>
          <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
            · {project.clips.length} {isAr ? 'مقطع' : 'clips'} · {project.pipOverlays.length} PIP
          </span>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 px-1.5 py-0.5">
          <button
            type="button"
            onClick={() => onChangeTimelineZoom(Math.max(0.5, Number((timelineZoom - 0.25).toFixed(2))))}
            aria-label={isAr ? 'تصغير الخط الزمني' : 'Zoom out timeline'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <input
            type="range"
            data-testid="timeline-zoom-slider"
            min={50}
            max={300}
            step={10}
            value={Math.round(timelineZoom * 100)}
            onChange={(e) => onChangeTimelineZoom(Number(e.target.value) / 100)}
            aria-label={isAr ? 'تكبير الخط الزمني' : 'Timeline zoom'}
            className="w-16 sm:w-24 accent-amber-500 cursor-pointer"
          />
          <button
            type="button"
            onClick={() => onChangeTimelineZoom(Math.min(3.0, Number((timelineZoom + 0.25).toFixed(2))))}
            aria-label={isAr ? 'تكبير الخط الزمني' : 'Zoom in timeline'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <span dir="ltr" className="font-mono text-[10px] text-amber-400 tabular-nums px-1">
            {timelineZoom.toFixed(1)}x
          </span>
        </div>
      </div>

      {/* Quick CapCut Clip Action Bar: Prominent Split + Reverse + Duplicate + Order + PIP + Delete */}
      {selectedClip ? (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            data-testid="timeline-split-btn"
            onClick={onSplitClip}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer"
          >
            <Scissors className="h-3.5 w-3.5" />
            <span>{isAr ? 'قص' : 'Split'}</span>
          </button>
          {project.clips.length > 1 ? (
            <button
              type="button"
              data-testid="timeline-merge-btn"
              onClick={() => onMergeClip(selectedClip.id)}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-2.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
            >
              <Combine className="h-3.5 w-3.5" />
              <span>{isAr ? 'دمج' : 'Merge'}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onToggleReverse(selectedClip.id)}
            className={`inline-flex min-h-[40px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold cursor-pointer ${
              selectedClip.reversed
                ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                : 'border-zinc-700 bg-zinc-900 text-zinc-200'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isAr ? 'عكس' : 'Rev'}</span>
          </button>
          <button
            type="button"
            onClick={() => onDuplicateClip(selectedClip.id)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{isAr ? 'تكرار' : 'Dup'}</span>
          </button>
          <button
            type="button"
            onClick={() => onReorderClip(selectedClip.id, 'left')}
            className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-200 cursor-pointer"
            aria-label="Move clip earlier"
          >
            ←
          </button>
          <button
            type="button"
            onClick={() => onReorderClip(selectedClip.id, 'right')}
            className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-200 cursor-pointer"
            aria-label="Move clip later"
          >
            →
          </button>
          <button
            type="button"
            onClick={() => onOpenPipTool()}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer"
          >
            <PictureInPicture2 className="h-3.5 w-3.5 text-amber-400" />
            <span>{isAr ? '+ تراكب' : '+ PIP'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenTextTool}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer"
          >
            <Smile className="h-3.5 w-3.5 text-amber-400" />
            <span>{isAr ? '+ نص/ملصق' : '+ Text/Sticker'}</span>
          </button>
          {project.clips.length > 1 ? (
            <button
              type="button"
              onClick={() => onDeleteClip(selectedClip.id)}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-rose-500/40 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-300 cursor-pointer"
              aria-label="Delete selected clip"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Scrollable & Pinch-Zoomable Multi-Track Canvas */}
      <div
        data-testid="multi-track-timeline"
        dir="ltr"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="relative overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 touch-pan-x"
      >
        <div className="relative space-y-2" style={{ width: `${trackMinWidthPx}px` }}>
          {/* Scrubbable Time Ruler */}
          <div
            role="button"
            tabIndex={0}
            aria-label={isAr ? 'شريط الزمن التفاعلي' : 'Interactive timeline ruler'}
            onClick={handleRulerSeek}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') onSeekPlayhead(Math.min(totalDurationSec, Number((playheadSec + 0.25).toFixed(2))));
              if (e.key === 'ArrowLeft') onSeekPlayhead(Math.max(0, Number((playheadSec - 0.25).toFixed(2))));
            }}
            className="relative h-6 border-b border-zinc-800 cursor-pointer select-none"
          >
            {rulerMarks.map((sec) => {
              const leftPx = Math.round(sec * pxPerSec);
              if (leftPx > trackMinWidthPx - 14) return null;
              return (
                <div
                  key={sec}
                  style={{ left: `${leftPx}px` }}
                  className="absolute top-0 bottom-0 flex flex-col justify-between"
                >
                  <span className="font-mono text-[9px] text-zinc-500 tabular-nums">
                    {sec}s
                  </span>
                  <div className="h-2 w-px bg-zinc-700" />
                </div>
              );
            })}
          </div>

          {/* Live Playhead Indicator Line */}
          <div
            style={{ left: `${playheadLeftPx}px` }}
            className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-amber-400"
          >
            <div className="-ml-1.5 h-2.5 w-3.5 rounded-b-sm bg-amber-400" />
          </div>

          {/* Track 1: Main Video Segments */}
          <div className="space-y-1">
            <div dir={isAr ? 'rtl' : 'ltr'} className="text-[11px] font-sans font-medium text-zinc-400">
              {isAr ? '1. الفيديو الرئيسي' : '1. Main Video Track'}
            </div>
            <div className="flex items-stretch gap-1">
              {project.clips.map((clip) => {
                const dur = computeClipOutputDurationSec(clip);
                const isSel = clip.id === selectedClip?.id;
                const widthPx = Math.max(84, Math.round(dur * pxPerSec));
                return (
                  <button
                    key={clip.id}
                    type="button"
                    data-testid={`timeline-clip-${clip.id}`}
                    onClick={() => onSelectClip(clip.id)}
                    style={{ width: `${widthPx}px` }}
                    className={`min-h-[52px] rounded-xl border px-2.5 py-1.5 text-start transition-colors cursor-pointer shrink-0 ${
                      isSel
                        ? 'border-amber-500 bg-amber-500/15 text-zinc-50'
                        : 'border-zinc-800 bg-zinc-900/90 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
                      <span className="truncate">{clip.label}</span>
                      <span className="font-mono text-[10px] text-amber-400 tabular-nums">
                        {dur.toFixed(1)}s
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-zinc-400 tabular-nums truncate">
                      {clip.speed}x{clip.reversed ? ' · REV' : ''}
                      {clip.transitionIn !== 'none' ? ` · ${clip.transitionIn}` : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Track 2: PIP / Overlay Track */}
          <div className="space-y-1">
            <div dir={isAr ? 'rtl' : 'ltr'} className="flex items-center justify-between text-[11px] font-sans font-medium text-zinc-400">
              <span>{isAr ? '2. تراكب اللقطات (PIP)' : '2. Overlay / PIP Track'}</span>
              <span className="font-mono tabular-nums">{project.pipOverlays.length}</span>
            </div>
            <div
              data-testid="timeline-pip-track"
              className="relative h-9 overflow-hidden rounded-lg border border-zinc-800/80 bg-zinc-900/70"
            >
              {project.pipOverlays.length === 0 ? (
                <button
                  type="button"
                  dir={isAr ? 'rtl' : 'ltr'}
                  onClick={() => onOpenPipTool()}
                  className="h-full w-full px-3 text-start font-sans text-[11px] text-zinc-500 hover:text-amber-300 cursor-pointer"
                >
                  {isAr ? '+ اضغط لإضافة تراكب فوق اللقطة (صورة أو فيديو)' : '+ Click to add PIP / Overlay layer'}
                </button>
              ) : (
                project.pipOverlays.map((pip) => {
                  const leftPx = Math.max(0, Math.min(trackMinWidthPx - 48, Math.round(pip.startSec * pxPerSec)));
                  const rawW = Math.max(54, Math.round((Math.min(totalDurationSec, pip.endSec) - pip.startSec) * pxPerSec));
                  const wPx = Math.min(rawW, Math.max(48, trackMinWidthPx - leftPx));
                  return (
                    <button
                      key={pip.id}
                      type="button"
                      data-testid={`timeline-pip-item-${pip.id}`}
                      onClick={() => onOpenPipTool(pip.id)}
                      style={{ left: `${leftPx}px`, width: `${wPx}px` }}
                      className="absolute top-1 bottom-1 rounded-md border border-sky-400/50 bg-sky-500/20 px-2 text-start font-mono text-[10px] text-sky-200 truncate hover:bg-sky-500/30 cursor-pointer"
                    >
                      PIP: {pip.label} ({pip.blendMode})
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Track 3: Text & Stickers Track */}
          <div className="space-y-1">
            <div dir={isAr ? 'rtl' : 'ltr'} className="flex items-center justify-between text-[11px] font-sans font-medium text-zinc-400">
              <span>{isAr ? '3. النصوص والملصقات' : '3. Text & Stickers Track'}</span>
              <span className="font-mono tabular-nums">{textAndStickerItems.length}</span>
            </div>
            <div
              data-testid="timeline-text-track"
              className="relative h-9 overflow-hidden rounded-lg border border-zinc-800/80 bg-zinc-900/70"
            >
              {textAndStickerItems.length === 0 ? (
                <button
                  type="button"
                  dir={isAr ? 'rtl' : 'ltr'}
                  onClick={onOpenTextTool}
                  className="h-full w-full px-3 text-start font-sans text-[11px] text-zinc-500 hover:text-amber-300 cursor-pointer"
                >
                  {isAr ? '+ اضغط لإضافة نص أو ملصق متحرك' : '+ Click to add text or sticker'}
                </button>
              ) : (
                textAndStickerItems.map((item) => {
                  const leftPx = Math.max(0, Math.min(trackMinWidthPx - 48, Math.round(item.startSec * pxPerSec)));
                  const rawW = Math.max(48, Math.round((Math.min(totalDurationSec, item.endSec) - item.startSec) * pxPerSec));
                  const wPx = Math.min(rawW, Math.max(48, trackMinWidthPx - leftPx));
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={onOpenTextTool}
                      style={{ left: `${leftPx}px`, width: `${wPx}px` }}
                      className={`absolute top-1 bottom-1 rounded-md border px-2 text-start font-sans text-[10px] truncate cursor-pointer ${
                        item.kind === 'sticker'
                          ? 'border-fuchsia-400/50 bg-fuchsia-500/20 text-fuchsia-200'
                          : 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Track 4: Motion Keyframes & FX/CC Strip */}
          <div className="space-y-1">
            <div dir={isAr ? 'rtl' : 'ltr'} className="flex items-center justify-between text-[11px] font-sans font-medium text-zinc-400">
              <span className="flex items-center gap-1">
                <Move className="h-3 w-3 text-amber-400" />
                {isAr ? '4. مفاتيح الحركة و FX / CC' : '4. Keyframes & FX/CC'}
              </span>
              <span className="font-mono text-[10px] tabular-nums">
                FX: {filterPlan.hasFx ? 'ON' : 'OFF'} · CC: {filterPlan.hasColorGrade ? 'ON' : '100%'}
              </span>
            </div>
            <div className="relative h-8 rounded-lg border border-zinc-800/80 bg-zinc-900/70 flex items-center">
              {project.keyframes.map((kf) => {
                const leftPx = Math.max(8, Math.min(trackMinWidthPx - 10, Math.round(kf.timeSec * pxPerSec)));
                return (
                  <button
                    key={kf.id}
                    type="button"
                    onClick={() => onOpenMotionAtTime(kf.timeSec)}
                    style={{ left: `${leftPx}px` }}
                    title={`${kf.timeSec.toFixed(2)}s · Scale ${kf.scalePct}%`}
                    className="absolute -translate-x-1/2 h-4 w-4 rotate-45 rounded-[2px] border border-amber-300 bg-amber-500 hover:scale-125 transition-transform cursor-pointer"
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
