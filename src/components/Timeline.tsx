import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Clip, Doc, MediaItem, Track, TrackId, TrackKind, TransitionKind } from '../types';
import { mediaTrackKind } from '../types';
import { MIN_CLIP, addTrack, getTrack, isLocked, removeTrack, reorderTrack, updateTrack, clipEnd, clipLen, makeRange, snap, snapMove, snapPoints, tracksBetween, type Cut } from '../lib/timeline';
import { canLink, expandSelection, moveSelection, rollTrim, slipTrim, sourceLimit, trimLinked, type DropMode, type EditTool } from '../lib/editing';
import { adjacentTo, setTransition, transitionWindows, TRANSITION_LABELS, MIN_TRANSITION, type TransitionWindow } from '../lib/transitions';
import { visibleKeyTimes } from '../lib/keyframes';
import { mediaStore } from '../lib/mediaStore';
import { dbToFrac, dbToGain, fmtDb, fmtPrecise, fmtShort, fracToDb } from '../lib/time';
import { dragState } from './dragState';
import { IMagnet, IRange, ISelect, ISplit, ITrash } from './Icons';
import { Waveform } from './Waveform';
import { clipVolumeDbAt, fadeLength, removeVolumeKey, setAudioFade, setClipVolumeAt, setVolumeKey, visibleVolumeKeys, volumeKeyTimelineTime } from '../lib/audioEnvelope';

const HEAD = 178;
const TRACK_H: Record<'video' | 'audio' | 'text', number> = { video: 100, audio: 64, text: 44 };
const TAG_BG = { video: 'var(--video)', audio: 'var(--audio)', text: 'var(--text-clip)' };
const TAG_INK = { video: '#fff', audio: 'var(--audio-ink)', text: '#fff' };
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200];

interface Props {
  doc: Doc;
  length: number;
  media: Map<string, MediaItem>;
  selected: string | null;
  selectedIds: string[];
  onSelectMany: (ids: string[]) => void;
  dropMode: DropMode;
  onDropMode: (mode: DropMode) => void;
  onBlade: () => void;
  onRipple: () => void;
  onCloseGap: () => void;
  onSeparateAudio: () => void;
  onLink: () => void;
  onUnlink: () => void;
  playhead: number;
  pps: number;
  zoomLabel: string;
  snapOn: boolean;
  onSelect: (id: string | null) => void;
  onLive: (doc: Doc) => void;
  onCommit: (doc: Doc, base: Doc) => void;
  onSeek: (t: number) => void;
  onDropMedia: (m: MediaItem, track: TrackId, t: number) => void;
  onSplit: () => void;
  onRemove: () => void;
  onToggleSnap: () => void;
  onSetIn: () => void;
  onSetOut: () => void;
  onClearRange: () => void;
  onLength: (delta: number) => void;
  onZoom: (dir: 1 | -1) => void;
  onAddText: () => void;
  tool: EditTool;
  onTool: (t: EditTool) => void;
  cut: Cut | null;
  onCut: (c: Cut | null) => void;
}

type DragMode = 'move' | 'l' | 'r' | 'vol' | 'roll-l' | 'roll-r' | 'slip' | 'vol-key' | 'fade-in' | 'fade-out';
interface ClipDrag {
  mode: DragMode;
  ids: string[];
  id: string;
  base: Doc;
  clip: Clip;
  x0: number;
  y0: number;
  /** volume drag: the band's top and height on screen */
  band?: { top: number; height: number };
  keyTime?: number;
  moved: boolean;
  last: Doc;
  lanes: { track: TrackId; top: number; bottom: number }[];
}
interface RangeDrag {
  mode: 'new' | 'a' | 'b' | 'move';
  base: Doc;
  t0: number;
  x0: number;
  moved: boolean;
  last: Doc;
}

export function Timeline(p: Props) {
  const { doc, length, media, selected, playhead, pps, snapOn } = p;
  const innerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // after a zoom, keep `t` at the same distance `x` from the left edge of the visible timeline
  const zoomAnchor = useRef<{ t: number; x: number } | null>(null);
  const wheelZoom = useRef(0);
  const latest = useRef({ pps, playhead, onZoom: p.onZoom });
  useLayoutEffect(() => {
    latest.current = { pps, playhead, onZoom: p.onZoom };
  });

  const zoomAround = (dir: 1 | -1, t: number, x: number) => {
    zoomAnchor.current = { t, x };
    latest.current.onZoom(dir);
  };
  const zoomButton = (dir: 1 | -1) => {
    const el = scrollRef.current;
    if (!el) return p.onZoom(dir);
    const x = HEAD + playhead * pps - el.scrollLeft;
    const visible = x >= HEAD && x <= el.clientWidth;
    zoomAround(dir, playhead, visible ? x : HEAD + (el.clientWidth - HEAD) / 2);
  };
  useLayoutEffect(() => {
    const a = zoomAnchor.current;
    const el = scrollRef.current;
    if (!a || !el) return;
    zoomAnchor.current = null;
    el.scrollLeft = Math.max(0, HEAD + a.t * pps - a.x);
  }, [pps]);

  // Shift + wheel scrolls sideways, Ctrl/Cmd + wheel (or trackpad pinch) zooms around the mouse
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        wheelZoom.current += e.deltaY * scale;
        const step = 60;
        if (Math.abs(wheelZoom.current) < step) return;
        const dir = wheelZoom.current < 0 ? 1 : -1;
        wheelZoom.current = 0;
        const x = e.clientX - el.getBoundingClientRect().left;
        const t = Math.max(0, (el.scrollLeft + x - HEAD) / latest.current.pps);
        zoomAround(dir, t, x);
      } else if (e.shiftKey) {
        e.preventDefault();
        const d = (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * scale;
        el.scrollLeft += d;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const clipDrag = useRef<ClipDrag | null>(null);
  const rangeDrag = useRef<RangeDrag | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{left: number; top: number; width: number; height: number} | null>(null);
  const [dropTrack, setDropTrack] = useState<TrackId | null>(null);

  const laneW = Math.ceil(length * pps + 80);
  const thr = 8 / pps;
  const range = doc.range;

  const ticks = useMemo(() => {
    const step = TICK_STEPS.find((s) => s * pps >= 64) ?? 3600;
    const out: { t: number; label: string }[] = [];
    for (let i = 0; i * step <= length + 60 / pps; i++) {
      const t = i * step;
      out.push({ t, label: step < 1 ? fmtPrecise(t) : fmtShort(t) });
    }
    return out;
  }, [pps, length]);

  const xToT = (clientX: number, el: Element) => (clientX - el.getBoundingClientRect().left) / pps;
  const points = (exclude: string | null) => snapPoints(doc.clips, exclude, playhead, range);

  // ---- range tool: pick a part of one or more tracks ----
  function onCutDown(e: React.PointerEvent, track: TrackId) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const inner = innerRef.current;
    if (!inner) return;
    const lanes = [...inner.querySelectorAll<HTMLElement>('[data-lane]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { track: el.dataset.lane as TrackId, top: r.top, bottom: r.bottom, left: r.left };
    });
    const left = lanes[0]?.left ?? 0;
    const pts = snapPoints(doc.clips, null, playhead, range);
    const tAt = (x: number) => {
      let t = Math.max(0, Math.min(length, (x - left) / pps));
      if (snapOn) t = snap(t, pts, thr);
      return t;
    };
    const t0 = tAt(e.clientX);
    const x0 = e.clientX;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      const t = tAt(ev.clientX);
      const ln = lanes.find((l) => ev.clientY >= l.top && ev.clientY < l.bottom) ?? (ev.clientY < lanes[0].top ? lanes[0] : lanes[lanes.length - 1]);
      p.onCut({ a: Math.min(t0, t), b: Math.max(t0, t), tracks: tracksBetween(track, ln.track, doc.tracks.map((t) => t.id)).filter((id) => !isLocked(doc, id)) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved) p.onCut(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  // ---- clips ----
  function onClipDown(e: React.PointerEvent, c: Clip) {
    if (e.button !== 0) return;
    if (p.tool === 'range') return onCutDown(e, c.track);
    e.stopPropagation();
    const group = expandSelection(doc, [c.id]);
    if (e.shiftKey) {
      p.onSelectMany(p.selectedIds.includes(c.id)
        ? p.selectedIds.filter(id => !group.includes(id))
        : [...p.selectedIds, ...group]);
      return;
    }
    const ids = p.selectedIds.includes(c.id) ? p.selectedIds : group;
    p.onSelectMany([...ids.filter(id => id !== c.id), c.id]);
    if (isLocked(doc, c.track)) return;
    const target = e.target as HTMLElement;
    const handle = target.closest<HTMLElement>('[data-handle]');
    const h = handle?.dataset.handle as DragMode | undefined;
    const box = target.closest('[data-band]')?.getBoundingClientRect();
    const keyTime = h === 'vol-key' ? Number(handle?.dataset.time) : undefined;
    if (e.altKey && box) {
      e.preventDefault();
      const t = c.start + Math.max(0, Math.min(clipLen(c), (e.clientX - box.left) / pps));
      const next = keyTime !== undefined
        ? removeVolumeKey(doc, c.id, keyTime)
        : setVolumeKey(doc, c.id, t, fracToDb((e.clientY - box.top) / box.height));
      p.onCommit(next, doc);
      return;
    }
    let band: ClipDrag['band'];
    if ((h === 'vol' || h === 'vol-key') && box) band = { top: box.top, height: box.height };
    // window listeners: the clip button is re-created when it changes track, which would drop pointer capture
    const move = (ev: PointerEvent) => onClipMove(ev);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      onClipUp();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    const lanes = [...(innerRef.current?.querySelectorAll<HTMLElement>('[data-lane]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect();
      return { track: el.dataset.lane as TrackId, top: r.top, bottom: r.bottom };
    });
    const mode: DragMode = h === 'vol' || h === 'vol-key' ? (band ? h : 'move')
      : h === 'fade-in' || h === 'fade-out' ? h
      : p.tool === 'slip' ? 'slip'
      : p.tool === 'roll' && (h === 'l' || h === 'r') ? (h === 'l' ? 'roll-l' : 'roll-r')
      : h ?? 'move';
    clipDrag.current = { mode, ids, id: c.id, base: doc, clip: c, x0: e.clientX, y0: e.clientY, band, keyTime, moved: false, last: doc, lanes };
  }
  function onClipMove(e: PointerEvent) {
    const d = clipDrag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    const c = d.clip;
    if ((d.mode === 'vol' || d.mode === 'vol-key') && d.band) {
      if (!d.moved && Math.abs(e.clientY - d.y0) < 2) return;
      const db = fracToDb((e.clientY - d.band.top) / d.band.height);
      d.moved = true;
      d.last = d.mode === 'vol-key' && d.keyTime !== undefined
        ? setVolumeKey(d.base, c.id, d.keyTime, db)
        : setClipVolumeAt(d.base, c.id, playhead, db);
      setDraggingId(c.id);
      p.onLive(d.last);
      return;
    }
    if (!d.moved && Math.abs(dx) < 3 && d.mode !== 'move') return;
    let next = d.base;
    if (d.mode === 'move') {
      const lane = d.lanes.find((l) => e.clientY >= l.top && e.clientY < l.bottom && getTrack(d.base, l.track)?.kind === getTrack(d.base, c.track)?.kind);
      const track = lane?.track ?? c.track;
      if (!d.moved && Math.abs(dx) < 3 && track === c.track) return;
      let s = c.start + dx / pps;
      if (snapOn) s = snapMove(s, clipLen(c), snapPoints(d.base.clips.filter(x => !d.ids.includes(x.id)), null, playhead, range), thr);
      next = moveSelection(d.base, d.ids, c.id, s, track);
    } else if (d.mode === 'slip') {
      next = slipTrim(d.base, c.id, dx / pps, sourceLimit(c, media));
    } else if (d.mode === 'fade-in' || d.mode === 'fade-out') {
      const edge = d.mode === 'fade-in' ? 'in' : 'out';
      next = setAudioFade(d.base, c.id, edge, fadeLength(c, edge) + (edge === 'in' ? dx : -dx) / pps);
    } else if (d.mode === 'l' || d.mode === 'roll-l') {
      let s = c.start + dx / pps;
      if (snapOn) s = snap(s, points(c.id), thr);
      next = d.mode === 'roll-l' ? rollTrim(d.base, c.id, 'l', s, x => sourceLimit(x, media))
        : trimLinked(d.base, c.id, 'l', s, x => sourceLimit(x, media));
    } else {
      let en = clipEnd(c) + dx / pps;
      if (snapOn) en = snap(en, points(c.id), thr);
      next = d.mode === 'roll-r' ? rollTrim(d.base, c.id, 'r', en, x => sourceLimit(x, media))
        : trimLinked(d.base, c.id, 'r', en, x => sourceLimit(x, media));
    }
    if (!d.moved) setDraggingId(c.id);
    d.moved = true;
    d.last = next;
    p.onLive(next);
  }
  function onClipUp() {
    const d = clipDrag.current;
    clipDrag.current = null;
    setDraggingId(null);
    if (d?.moved) p.onCommit(d.last, d.base);
  }

  // Drag a rectangle through empty timeline space to select intersecting clips.
  function onMarqueeDown(e: React.PointerEvent) {
    if (e.button !== 0 || !innerRef.current) return;
    e.preventDefault();
    const inner = innerRef.current;
    const x0 = e.clientX, y0 = e.clientY;
    const initial = e.shiftKey ? p.selectedIds : [];
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      const left = Math.min(x0, ev.clientX), right = Math.max(x0, ev.clientX);
      const top = Math.min(y0, ev.clientY), bottom = Math.max(y0, ev.clientY);
      const bounds = inner.getBoundingClientRect();
      setMarquee({ left: left - bounds.left, top: top - bounds.top, width: right-left, height: bottom-top });
      const ids = [...inner.querySelectorAll<HTMLElement>('[data-clip-id]')].filter(el => {
        const r = el.getBoundingClientRect();
        return left <= r.right && right >= r.left && top <= r.bottom && bottom >= r.top;
      }).map(el => el.dataset.clipId!);
      p.onSelectMany(expandSelection(doc, [...initial, ...ids]));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved) p.onSelectMany(initial);
      setMarquee(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  // ---- ruler (playhead) ----
  const scrub = useRef(false);
  function onRulerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrub.current = true;
    p.onSeek(Math.min(length, Math.max(0, xToT(e.clientX, e.currentTarget))));
  }
  function onRulerMove(e: React.PointerEvent) {
    if (scrub.current) p.onSeek(Math.min(length, Math.max(0, xToT(e.clientX, e.currentTarget))));
  }

  // ---- dragging the playhead itself ----
  const nearPlayhead = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.abs(e.clientX - r.left - playhead * pps) <= 6;
  };
  function onPlayheadDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const inner = innerRef.current;
    if (!inner) return;
    const at = (x: number) => Math.min(length, Math.max(0, (x - inner.getBoundingClientRect().left - HEAD) / pps));
    const move = (ev: PointerEvent) => p.onSeek(at(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  // ---- export range strip ----
  function onRangeDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const t = Math.max(0, Math.min(length, xToT(e.clientX, e.currentTarget)));
    const edge = 7 / pps;
    let mode: RangeDrag['mode'] = 'new';
    if (range) {
      if (Math.abs(t - range.a) <= edge) mode = 'a';
      else if (Math.abs(t - range.b) <= edge) mode = 'b';
      else if (t > range.a && t < range.b) mode = 'move';
    }
    rangeDrag.current = { mode, base: doc, t0: t, x0: e.clientX, moved: false, last: doc };
  }
  function onRangeMove(e: React.PointerEvent) {
    const d = rangeDrag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
    d.moved = true;
    let t = Math.max(0, Math.min(length, xToT(e.clientX, e.currentTarget)));
    const pts = snapPoints(doc.clips, null, playhead, null);
    if (snapOn) t = snap(t, pts, thr);
    const r0 = d.base.range;
    let r = null;
    if (d.mode === 'new' || !r0) r = makeRange(d.t0, t, length);
    else if (d.mode === 'a') r = makeRange(t, r0.b, length);
    else if (d.mode === 'b') r = makeRange(r0.a, t, length);
    else {
      const len = r0.b - r0.a;
      const a = Math.max(0, Math.min(length - len, r0.a + (t - d.t0)));
      r = makeRange(a, a + len, length);
    }
    d.last = { ...d.base, range: r ?? (d.mode === 'new' ? d.base.range : r0) };
    p.onLive(d.last);
  }
  function onRangeUp() {
    const d = rangeDrag.current;
    rangeDrag.current = null;
    if (d?.moved) p.onCommit(d.last, d.base);
  }

  const transitionDrag = useRef<{ base: Doc; window: TransitionWindow; x: number; last: Doc } | null>(null);
  const windows = useMemo(() => transitionWindows(doc.clips,doc.transitions),[doc.clips,doc.transitions]);
  const pair = selected ? adjacentTo(doc.clips,selected) : null;
  const transition = pair ? windows.find(w => w.left.id === pair.left.id && w.right.id === pair.right.id)?.transition : undefined;
  function resizeDown(e: React.PointerEvent, w: TransitionWindow) {
    e.stopPropagation(); e.preventDefault();
    if (isLocked(doc,w.left.track)) return;
    p.onSelect(w.left.id);
    transitionDrag.current = {base:doc,window:w,x:e.clientX,last:doc};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function resizeMove(e: React.PointerEvent) {
    const d = transitionDrag.current;
    if (!d) return;
    e.stopPropagation();
    const duration = Math.round((d.window.transition.duration + 2 * (e.clientX-d.x)/pps)*100)/100;
    d.last = setTransition(d.base,d.window,d.window.transition.kind,duration);
    p.onLive(d.last);
  }
  function resizeUp(e: React.PointerEvent, cancelled = false) {
    const d = transitionDrag.current;
    if (!d) return;
    e.stopPropagation();
    transitionDrag.current = null;
    if (cancelled) p.onLive(d.base);
    else if (d.last !== d.base) p.onCommit(d.last,d.base);
  }
  const selClip = doc.clips.find((c) => c.id === selected) ?? null;
  const unlocked = (c: Clip) => expandSelection(doc,[c.id]).every(id=>!isLocked(doc,doc.clips.find(x=>x.id===id)!.track));
  const canEdit = doc.clips.some(c => p.selectedIds.includes(c.id) && unlocked(c));
  const atBlade = (c: Clip) => unlocked(c) && playhead >= c.start + MIN_CLIP && playhead <= clipEnd(c) - MIN_CLIP;
  const canBlade = doc.clips.some(atBlade);
  const canSplit = doc.clips.some(c => (!p.selectedIds.length || p.selectedIds.includes(c.id)) && atBlade(c));
  const canSeparate = selClip && !selClip.audioDetached && !selClip.linkId && !isLocked(doc, selClip.track) && getTrack(doc, selClip.track)?.kind === 'video' && media.get(selClip.mediaId)?.hasAudio;
  const canUnlink = doc.clips.some(c => p.selectedIds.includes(c.id) && !!c.linkId) && !doc.clips.some(c => p.selectedIds.includes(c.id) && isLocked(doc,c.track));

  return (
    <section aria-label="Timeline" className="tl">
      <div className="tl-bar">
        <div role="group" aria-label="Tools" className="grp" style={{ gap: 4 }}>
          <button className={'btn icon s34' + (p.tool === 'select' ? ' on' : '')} aria-pressed={p.tool === 'select'} aria-label="Select tool" title="Select and move clips (A)" onClick={() => p.onTool('select')}>
            <ISelect />
          </button>
          <button className={'btn icon s34' + (p.tool === 'range' ? ' on' : '')} aria-pressed={p.tool === 'range'} aria-label="Range tool" title="Drag across tracks to pick a part to remove (R)" onClick={() => p.onTool('range')}>
            <IRange />
          </button>
          <button className={'btn sm' + (p.tool === 'roll' ? ' on' : '')} aria-pressed={p.tool === 'roll'} title="Drag the shared edge of adjacent clips" onClick={() => p.onTool('roll')}>Roll</button>
          <button className={'btn sm' + (p.tool === 'slip' ? ' on' : '')} aria-pressed={p.tool === 'slip'} title="Drag the source window without moving the clip" onClick={() => p.onTool('slip')}>Slip</button>
        </div>
        <button className="btn" onClick={p.onSplit} disabled={!canSplit} title="Split selected clips, or all unlocked tracks if none selected">
          <ISplit size={14} />
          Split
        </button>
        <button className="btn" disabled={!canBlade} title="Blade at playhead across unlocked tracks (Ctrl+B or S)" onClick={p.onBlade}>Blade all</button>
        <button
          className="btn danger"
          onClick={p.onRemove}
          disabled={!canEdit && !p.cut}
          title={p.cut ? 'Remove the picked part, leaving a gap (Delete)' : 'Remove the selected clip from the timeline (Delete)'}
        >
          <ITrash size={14} />
          {p.cut ? 'Remove range' : 'Remove'}
        </button>
        <button className="btn" onClick={p.onRipple} disabled={!canEdit && !p.cut} title="Remove selection and close its space (Shift+Delete)">Ripple delete</button>
        <button className="btn" disabled={!canEdit || !selClip} title="Close gap before primary selected clip" onClick={p.onCloseGap}>Close gap</button>
        <button className="btn" disabled={!canSeparate} onClick={p.onSeparateAudio}>Separate audio</button>
        <button className="btn" disabled={!canLink(doc, p.selectedIds)} onClick={p.onLink}>Link</button>
        <button className="btn" disabled={!canUnlink} onClick={p.onUnlink}>Unlink</button>
        <label className="grp"><span className="lbl">Drop</span><select className="btn track-add" aria-label="Drop mode" value={p.dropMode} onChange={e => p.onDropMode(e.target.value as DropMode)}>
          <option value="fit">Fit</option><option value="insert">Insert</option><option value="overwrite">Overwrite</option>
        </select></label>
        {p.cut && (
          <span className="tc" style={{ fontSize: 12, color: 'var(--accent-soft)' }} data-testid="cut-label">
            {fmtPrecise(p.cut.a)} – {fmtPrecise(p.cut.b)} · {p.cut.tracks.map((id) => getTrack(doc, id)?.name ?? id).join(', ')}
          </span>
        )}
        <div className="vsep" aria-hidden />
        <select className="btn track-add" aria-label="Add track" value="" onChange={(e) => {
          if (!e.target.value) return;
          p.onCommit(addTrack(doc, e.target.value as TrackKind), doc);
          p.onCut(null);
        }}>
          <option value="" disabled>+ Add track</option>
          <option value="video">Video track</option>
          <option value="audio">Audio track</option>
          <option value="text">Text track</option>
        </select>
        <button className="btn" onClick={p.onAddText} title="Add a text clip at the playhead (T)">
          <span className="tglyph" aria-hidden style={{ background: 'var(--text-clip)', color: '#fff' }}>
            T
          </span>
          Add text
        </button>
        <button className={'btn' + (snapOn ? ' on' : '')} aria-pressed={snapOn} onClick={p.onToggleSnap} title="Snap clips to edges and the playhead">
          <IMagnet size={14} />
          Snap
        </button>
        <div className="vsep" aria-hidden />
        <div role="group" aria-label="Export range" className="grp">
          <span className="lbl">Export range</span>
          <span className="tc" style={{ fontSize: 12, color: range ? 'var(--accent-soft)' : 'var(--muted)', minWidth: 112 }} data-testid="range-label">
            {range ? `${fmtPrecise(range.a)} – ${fmtPrecise(range.b)}` : 'Whole timeline'}
          </span>
          <button className="btn sm" onClick={p.onSetIn} title="Start the range at the playhead (I)">
            Set in
          </button>
          <button className="btn sm" onClick={p.onSetOut} title="End the range at the playhead (O)">
            Set out
          </button>
          <button className="btn sm" onClick={p.onClearRange} disabled={!range} aria-label="Clear export range">
            Clear
          </button>
        </div>
        <div className="grow" />
        <div role="group" aria-label="Timeline length" className="grp" style={{ marginRight: 6 }}>
          <span className="lbl">Timeline length</span>
          <button className="btn sm" onClick={() => p.onLength(-10)} aria-label="Shorten timeline by 10 seconds">
            −10s
          </button>
          <span className="tc" style={{ fontSize: 12, minWidth: 44, textAlign: 'center' }} data-testid="tl-length">
            {fmtShort(length)}
          </span>
          <button className="btn sm" onClick={() => p.onLength(10)} aria-label="Extend timeline by 10 seconds">
            +10s
          </button>
        </div>
        <button className="btn icon s34" onClick={() => zoomButton(-1)} aria-label="Zoom out" title="Zoom out (Ctrl + scroll)" style={{ fontSize: 16 }}>
          −
        </button>
        <span className="tc" style={{ fontSize: 12, color: 'var(--text2)', minWidth: 44, textAlign: 'center' }}>
          {p.zoomLabel}
        </span>
        <button className="btn icon s34" onClick={() => zoomButton(1)} aria-label="Zoom in" title="Zoom in (Ctrl + scroll)" style={{ fontSize: 16 }}>
          +
        </button>
      </div>

      <div className="tl-scroll" ref={scrollRef} data-testid="tl-scroll">
        <div className="tl-inner" ref={innerRef} style={{ width: HEAD + laneW }}>
          <div className="tl-row">
            <div className="tl-head" style={{ height: 22, paddingLeft: 12, fontSize: 10.5, lineHeight: '22px', color: 'var(--muted)', background: 'var(--panel)' }}>
              Export range
            </div>
            <div
              className="rangestrip"
              style={{ width: laneW }}
              onPointerDown={onRangeDown}
              onContextMenu={(e) => {
                e.preventDefault();
                rangeDrag.current = null;
                if (range) p.onClearRange();
              }}
              onPointerMove={onRangeMove}
              onPointerUp={onRangeUp}
              onPointerCancel={onRangeUp}
              data-testid="range-strip"
              title="Drag to choose the part to export. Right-click to clear it."
            >
              {range && (
                <span className="rangebox tc" style={{ left: range.a * pps, width: Math.max(4, (range.b - range.a) * pps) }}>
                  <span className="edge" style={{ left: 0 }} />
                  {fmtPrecise(range.a)} – {fmtPrecise(range.b)}
                  <span className="edge" style={{ right: 0 }} />
                </span>
              )}
            </div>
          </div>
          <div className="tl-row">
            <div className="tl-head" style={{ height: 28 }} />
            <div
              className="ruler"
              style={{ width: laneW }}
              onPointerDown={onRulerDown}
              onPointerMove={onRulerMove}
              onPointerUp={() => (scrub.current = false)}
              onPointerCancel={() => (scrub.current = false)}
              role="slider"
              aria-label="Playhead"
              aria-valuemin={0}
              aria-valuemax={length}
              aria-valuenow={Math.round(playhead * 10) / 10}
              aria-valuetext={fmtPrecise(playhead)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  e.stopPropagation();
                  p.onSeek(Math.max(0, Math.min(length, playhead + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1))));
                }
              }}
              data-testid="ruler"
            >
              {ticks.map(({ t, label }) => (
                <span key={t} className="tick tc" style={{ left: t * pps }}>
                  {label}
                </span>
              ))}
            </div>
          </div>

          {doc.tracks.map((tr, index) => {
            const h = TRACK_H[tr.kind];
            const video = tr.kind === 'video';
            return (
              <div className="tl-row" key={tr.id}>
                <TrackHeader track={tr} height={h} index={index} count={doc.tracks.length}
                  onUpdate={(patch) => {
                    p.onCommit(updateTrack(doc, tr.id, patch), doc);
                    if (patch.locked) p.onCut(null);
                  }}
                  onMove={(dir) => {
                    p.onCommit(reorderTrack(doc, tr.id, dir), doc);
                    p.onCut(null);
                  }}
                  onRemove={() => {
                    if (doc.clips.some((c) => c.track === tr.id) &&
                        !window.confirm(`Remove "${tr.name}" and its clips? You can undo this.`)) return;
                    p.onCommit(removeTrack(doc, tr.id), doc);
                    if (selClip?.track === tr.id) p.onSelect(null);
                    p.onCut(null);
                  }}
                />
                <div
                  className={'lane' + (dropTrack === tr.id ? ' drop' : '') + (p.tool === 'range' ? ' rangetool' : '') + (tr.locked ? ' locked' : '') + (tr.hidden ? ' hidden-track' : '')}
                  data-lane={tr.id}
                  data-testid={`lane-${tr.id}`}
                  style={{ width: laneW, height: h, background: video ? '#14171B' : tr.kind === 'text' ? '#16141B' : '#121519' }}
                  onPointerDown={(e) => {
                    // grabbing the playhead line on an empty part of a track drags it
                    if (e.target === e.currentTarget && nearPlayhead(e)) return onPlayheadDown(e);
                    if (p.tool === 'range') return onCutDown(e, tr.id);
                    if (e.target === e.currentTarget && p.tool === 'select') return onMarqueeDown(e);
                    if (e.target === e.currentTarget) p.onSelect(null);
                  }}
                  onPointerMove={(e) => {
                    const el = e.currentTarget as HTMLElement;
                    const want = e.target === e.currentTarget && nearPlayhead(e) ? 'ew-resize' : '';
                    if (el.style.cursor !== want) el.style.cursor = want;
                  }}
                  onDragOver={(e) => {
                    const m = dragState.media;
                    if (m && mediaTrackKind(m.kind) === tr.kind && !tr.locked) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                      if (dropTrack !== tr.id) setDropTrack(tr.id);
                    }
                  }}
                  onDragLeave={() => setDropTrack(null)}
                  onDrop={(e) => {
                    const m = dragState.media;
                    setDropTrack(null);
                    if (!m || mediaTrackKind(m.kind) !== tr.kind || tr.locked) return;
                    e.preventDefault();
                    let t = Math.max(0, xToT(e.clientX, e.currentTarget));
                    if (snapOn) t = snap(t, points(null), thr);
                    p.onDropMedia(m, tr.id, t);
                    dragState.media = null;
                  }}
                >
                  {doc.clips
                    .filter((c) => c.track === tr.id)
                    .map((c) => (
                      <ClipView
                        key={c.id}
                        clip={c}
                        kind={tr.kind}
                        media={media.get(c.mediaId)}
                        pps={pps}
                        selected={p.selectedIds.includes(c.id)}
                        dragging={!!draggingId && (c.id === draggingId || p.selectedIds.includes(c.id))}
                        onDown={onClipDown}
                        onSelect={() => p.onSelect(c.id)}
                      />
                    ))}
                  {windows.filter(w => w.left.track === tr.id).map(w => (
                    <div key={w.left.id} className="transition-marker" data-testid="transition-marker"
                      title={TRANSITION_LABELS[w.transition.kind] + ' · ' + w.transition.duration.toFixed(2) + 's'}
                      style={{ left: w.start*pps, width: Math.max(10,(w.end-w.start)*pps) }}
                      onPointerDown={e => {e.stopPropagation(); p.onSelect(w.left.id);}}>
                      <span aria-hidden>◀▶</span>
                      <button type="button" className="transition-edge" aria-label="Resize transition" disabled={tr.locked}
                        onPointerDown={e => resizeDown(e,w)} onPointerMove={resizeMove}
                        onPointerUp={e => resizeUp(e)} onPointerCancel={e => resizeUp(e,true)}
                        onKeyDown={e => {
                          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                          e.stopPropagation(); e.preventDefault();
                          p.onCommit(setTransition(doc,w,w.transition.kind,w.transition.duration+(e.key==='ArrowRight' ? 0.1 : -0.1)),doc);
                        }}/>
                    </div>
                  ))}
                  {p.cut && !tr.locked && p.cut.tracks.includes(tr.id) && (
                    <div className="cutov" data-testid={`cut-${tr.id}`} style={{ left: p.cut.a * pps, width: Math.max(2, (p.cut.b - p.cut.a) * pps) }} aria-hidden />
                  )}
                </div>
              </div>
            );
          })}

          {marquee && <div aria-hidden data-testid="selection-marquee" style={{ position:'absolute', ...marquee, pointerEvents:'none', background:'rgba(96,165,250,.15)', border:'1px solid #60a5fa', zIndex: 6 }} />}
          {range && <div className="overlay rangeov" aria-hidden style={{ left: HEAD + range.a * pps, width: (range.b - range.a) * pps }} />}
          <div className="overlay endzone" aria-hidden style={{ left: HEAD + length * pps }}>
            <span className="tc">END {fmtShort(length)}</span>
          </div>
          <div className="overlay playhead" aria-hidden style={{ left: HEAD + playhead * pps - 1 }} data-testid="playhead" />
        </div>
      </div>
      <div className="transition-controls" role="group" aria-label="Clip transition">
        {pair ? <><label>Transition at {fmtPrecise(pair.cut)}
          <select className="btn" aria-label="Transition" disabled={isLocked(doc,pair.left.track)}
            value={transition?.kind ?? ''} onChange={e => p.onCommit(setTransition(doc,pair,e.target.value as TransitionKind || null,transition?.duration ?? 1),doc)}>
            <option value="">None</option>
            {(Object.entries(TRANSITION_LABELS) as [TransitionKind,string][]).filter(([kind]) => getTrack(doc,pair.left.track)?.kind !== 'audio' || kind === 'dissolve')
              .map(([kind,label]) => <option key={kind} value={kind}>{getTrack(doc,pair.left.track)?.kind === 'audio' ? 'Audio crossfade' : label}</option>)}
          </select>
        </label>
        {transition && <label>Duration (s)
          <input className="text transition-duration" aria-label="Transition duration" key={pair.left.id+':'+transition.duration}
            type="number" min={MIN_TRANSITION} max={pair.maxDuration} step={0.05} defaultValue={Number(transition.duration.toFixed(3))}
            disabled={isLocked(doc,pair.left.track)} onBlur={e => {
              const duration = e.currentTarget.valueAsNumber;
              if (Number.isFinite(duration)) p.onCommit(setTransition(doc,pair,transition.kind,duration),doc);
              e.currentTarget.value = String(Number((Number.isFinite(duration) ? Math.min(pair.maxDuration,Math.max(MIN_TRANSITION,duration)) : transition.duration).toFixed(3)));
            }} onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') { e.currentTarget.value = String(transition.duration); e.currentTarget.blur(); }
            }}/>
        </label>}
        {transition && <span className="sub">Drag the transition edge to resize</span>}</> : <span className="sub">Select a clip next to another clip on the same track to add a transition.</span>}
      </div>

      <p className="shortcuts">
        <kbd>Space</kbd> play · <kbd>S</kbd> / <kbd>Ctrl</kbd>+<kbd>B</kbd> blade all · <kbd>Del</kbd> remove · <kbd>Shift</kbd>+<kbd>Del</kbd> ripple · <kbd>Shift</kbd>+click or drag marquee to select multiple clips · <kbd>R</kbd> range tool (drag to pick a part, then <kbd>Del</kbd>) · <kbd>A</kbd> select tool · <kbd>T</kbd> add text · <kbd>Ctrl</kbd>+<kbd>C</kbd>/<kbd>V</kbd> copy and paste a clip at the playhead ·{' '}
        <kbd>I</kbd>/<kbd>O</kbd> set range (right-click the range to clear it) · drag the red playhead to scrub · <kbd>Shift</kbd>+scroll move sideways · <kbd>Ctrl</kbd>+scroll zoom · drag clip edges to trim or extend
      </p>
    </section>
  );
}

interface TrackHeaderProps {
  track: Track;
  height: number;
  index: number;
  count: number;
  onUpdate: (patch: Partial<Pick<Track, 'name' | 'muted' | 'solo' | 'hidden' | 'locked'>>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}

function TrackHeader({ track: tr, height, index, count, onUpdate, onMove, onRemove }: TrackHeaderProps) {
  const toggle = (key: 'muted' | 'solo' | 'hidden' | 'locked', label: string, glyph: string) => (
    <button type="button" className="track-control" title={label} aria-label={label} aria-pressed={tr[key]}
      onClick={() => onUpdate({ [key]: !tr[key] })}>{glyph}</button>
  );
  return (
    <div className="tl-head track" style={{ height }} data-testid={`track-${tr.id}`}>
      <div className="track-title">
        <span className="tag tc" style={{ background: TAG_BG[tr.kind], color: TAG_INK[tr.kind] }} title={tr.kind}>
          {tr.kind[0].toUpperCase()}
        </span>
        <input key={tr.name} className="track-name" aria-label={`Rename ${tr.name}`} title="Rename track"
          defaultValue={tr.name} onBlur={(e) => {
            const name = e.currentTarget.value.trim();
            e.currentTarget.value = name || tr.name;
            if (name) onUpdate({ name });
          }} onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.value = tr.name;
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
          }} />
      </div>
      <div className="track-controls">
        {tr.kind !== 'text' && toggle('muted', `Mute ${tr.name}`, 'M')}
        {tr.kind !== 'text' && toggle('solo', `Solo ${tr.name}`, 'S')}
        {tr.kind !== 'audio' && toggle('hidden', `Hide ${tr.name}`, 'H')}
        {toggle('locked', `Lock ${tr.name}`, 'L')}
        <button className="track-control" aria-label={`Move ${tr.name} up`} title="Move track up" disabled={index === 0} onClick={() => onMove(-1)}>↑</button>
        <button className="track-control" aria-label={`Move ${tr.name} down`} title="Move track down" disabled={index === count - 1} onClick={() => onMove(1)}>↓</button>
        <button className="track-control track-remove" aria-label={`Remove ${tr.name}`} title="Remove track (and its clips)" disabled={tr.locked} onClick={onRemove}>×</button>
      </div>
    </div>
  );
}

interface ClipProps {
  clip: Clip;
  kind: TrackKind;
  media: MediaItem | undefined;
  pps: number;
  selected: boolean;
  dragging: boolean;
  onDown: (e: React.PointerEvent, c: Clip) => void;
  onSelect: () => void;
}

function ClipView(props: ClipProps) {
  if (props.clip.text) return <TextClipView {...props} />;
  return <MediaClipView {...props} />;
}

function ClipKeyframes({ clip, width, pps }: { clip: Clip; width: number; pps: number }) {
  return (
    <span className="clip-keyframes" aria-hidden>
      {visibleKeyTimes(clip).map((time) => (
        <span key={time} data-testid="clip-keyframe" className="clip-keyframe"
          style={{ left: Math.max(3, Math.min(width - 4, (time - clip.start) * pps)) }}
          title={`Keyframe at ${fmtPrecise(time)}`} />
      ))}
    </span>
  );
}

function TextClipView({ clip: c, pps, selected, dragging, onDown, onSelect }: ClipProps) {
  const width = Math.max(clipLen(c) * pps - 2, 8);
  const label = (c.text?.content || 'Empty text').split('\n')[0];
  return (
    <button
      className={'clip t' + (selected ? ' sel' : '') + (dragging ? ' dragging' : '')}
      style={{
        left: c.start * pps + 1,
        width,
        height: 33,
        background: 'var(--text-clip)',
        color: '#fff',
        boxShadow: selected ? '0 0 0 2px #fff' : 'inset 0 0 0 1px rgba(0,0,0,0.3)',
        zIndex: selected ? 2 : 1,
      }}
      aria-label={`Text "${label}", ${fmtPrecise(c.start)} to ${fmtPrecise(clipEnd(c))}`}
      aria-pressed={selected}
      onPointerDown={(e) => onDown(e, c)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelect();
      }}
      data-testid="clip"
      data-clip-id={c.id}
      data-link-id={c.linkId}
    >
      <span className="name">
        <span className="tglyph" aria-hidden>
          T
        </span>{' '}
        {label}
      </span>
      <span className="handle l" data-handle="l" aria-hidden />
      <span className="handle r" data-handle="r" aria-hidden />
      <ClipKeyframes clip={c} width={width} pps={pps} />
    </button>
  );
}

function MediaClipView({ clip: c, kind, media: m, pps, selected, dragging, onDown, onSelect }: ClipProps) {
  const video = kind === 'video';
  const width = Math.max(clipLen(c) * pps - 2, 8);
  const h = video ? 87 : 51;
  const rt = m ? mediaStore.get(m.id) : undefined;
  const gain = c.muted ? 0 : dbToGain(c.volumeDb);
  const linked = video && !!m?.hasAudio && !c.audioDetached;
  const name = m?.name ?? 'Missing file';
  const missing = !m?.available;
  const vol = (bandH: number) => {
    const keys = visibleVolumeKeys(c);
    const y = (db: number) => Math.round(dbToFrac(c.muted ? -30 : db) * (bandH - 2));
    const x = (t: number) => Math.max(0, Math.min(width, (t - c.start) * pps));
    const times = [c.start, ...keys.map((k) => volumeKeyTimelineTime(c, k.time)), clipEnd(c)];
    return <>
      {(['in', 'out'] as const).map((edge) => {
        const w = Math.min(width, fadeLength(c, edge) * pps);
        return <span key={edge} className={`audio-fade ${edge}`} style={{ width: w }} aria-hidden />;
      })}
      {(['in', 'out'] as const).map((edge) => {
        const pos = Math.max(5, Math.min(width - 5, edge === 'in' ? fadeLength(c, edge) * pps : width - fadeLength(c, edge) * pps));
        return <span key={edge} className="fade-handle" data-testid={`fade-${edge}`} data-handle={`fade-${edge}`} style={{ left: pos }} title={`Drag to set fade ${edge}`} />;
      })}
      {c.volumeKeys?.length ? <>
        <svg className="volume-curve" viewBox={`0 0 ${width} ${bandH}`} preserveAspectRatio="none" aria-hidden>
          <polyline points={times.map((t) => `${x(t)},${y(clipVolumeDbAt(c, t))}`).join(' ')} fill="none" stroke="#fff" strokeWidth="1.5" />
        </svg>
        {keys.map((key) => {
          const t = volumeKeyTimelineTime(c, key.time);
          return <span key={key.time} className="volume-key" data-handle="vol-key" data-testid="volume-key" data-time={t}
            title={`${fmtDb(key.db, false)} at ${fmtPrecise(t)}. Drag vertically; Alt+click to remove.`}
            style={{ left: Math.max(4, Math.min(width - 4, x(t))), top: y(key.db) }} />;
        })}
      </> : (
    <span
      className={'volline' + (c.muted ? ' muted' : '')}
      style={{ top: Math.round(dbToFrac(c.muted ? -30 : c.volumeDb) * (bandH - 2)) }}
      data-handle="vol"
      data-testid="vol-line"
      title={`Volume ${fmtDb(c.volumeDb, c.muted)}: drag up/down; Alt+click adds a keyframe`}
    >
      {dragging && <span className="voltip tc" style={dbToFrac(c.muted ? -30 : c.volumeDb) < 0.5 ? { top: 4 } : undefined}>{fmtDb(c.volumeDb, c.muted)}</span>}
    </span>
      )}
    </>;
  };
  return (
    <button
      className={'clip' + (video ? ' v' : ' a') + (selected ? ' sel' : '') + (dragging ? ' dragging' : '') + (missing ? ' missing' : '')}
      style={{
        left: c.start * pps + 1,
        width,
        height: h,
        background: video ? 'var(--video)' : 'var(--audio)',
        color: video ? '#fff' : 'var(--audio-ink)',
        boxShadow: selected ? '0 0 0 2px #fff' : 'inset 0 0 0 1px rgba(0,0,0,0.3)',
        zIndex: selected ? 2 : 1,
      }}
      aria-label={`${name}, ${fmtPrecise(c.start)} to ${fmtPrecise(clipEnd(c))}${missing ? ', file missing' : ''}`}
      aria-pressed={selected}
      onPointerDown={(e) => onDown(e, c)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelect();
      }}
      data-testid="clip"
      data-clip-id={c.id}
      data-link-id={c.linkId}
    >
      {video && rt?.thumb && <span className="film" style={{ backgroundImage: `url(${rt.thumb})`, bottom: linked ? 36 : 0 }} aria-hidden />}
      {!video && (
        <span className="aband" data-band title="Alt+click to add volume keyframe">
          <Waveform peaks={rt?.peaks} from={c.in} to={c.out} width={width} height={30} gain={gain} color="rgba(27,20,5,0.45)" bottom={0} />
          {vol(30)}
        </span>
      )}
      {linked && (
        <span className="band" style={{ background: c.muted ? '#6B5A33' : 'var(--audio)' }} data-testid="clip-audio" data-band title="Alt+click to add volume keyframe">
          <Waveform peaks={rt?.peaks} from={c.in} to={c.out} width={width} height={34} gain={gain} color="rgba(27,20,5,0.45)" bottom={0} />
          <span className="vol tc">Audio · {fmtDb(c.volumeDb, c.muted)}</span>
          {vol(36)}
        </span>
      )}
      <span className="name">{name}</span>
      {!linked && <span className="dur tc">{fmtPrecise(clipLen(c))}</span>}
      <span className="handle l" data-handle="l" aria-hidden />
      <span className="handle r" data-handle="r" aria-hidden />
      {video && <ClipKeyframes clip={c} width={width} pps={pps} />}
    </button>
  );
}
