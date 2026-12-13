import { useRef } from 'react';
import type { Clip, Doc, MediaItem } from '../types';
import { clipsAt, updateClip } from '../lib/timeline';
import { hitClip, isDefaultTf, layout, tfOf } from '../engine/compose';

const W = 1280;
const H = 720;

interface Props {
  doc: Doc;
  playhead: number;
  media: Map<string, MediaItem>;
  selected: string | null;
  onSelect: (id: string) => void;
  onLive: (d: Doc) => void;
  onCommit: (d: Doc, base: Doc) => void;
}

const dims = (m: MediaItem | undefined) => [m?.width || 16, m?.height || 9] as const;

/** Box around the selected video clip in the preview; drag a picture to move it (like Final Cut's on-screen transform). */
export function PreviewOverlay({ doc, playhead, media, selected, onSelect, onLive, onCommit }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const visible = clipsAt(doc.clips.filter((c) => c.track[0] === 'V'), playhead);
  // top first: V2 above V1
  visible.sort((a, b) => (a.track === 'V2' ? -1 : 1) - (b.track === 'V2' ? -1 : 1));
  const sel = visible.find((c) => c.id === selected) ?? null;

  const toFrame = (e: React.PointerEvent | PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H, sx: W / r.width, sy: H / r.height };
  };

  function onDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const p = toFrame(e);
    const hit = (c: Clip) => {
      const [sw, sh] = dims(media.get(c.mediaId));
      return hitClip(p.x, p.y, sw, sh, W, H, c.tf);
    };
    const target = sel && hit(sel) ? sel : visible.find(hit);
    if (!target) return;
    e.preventDefault();
    // so keyboard shortcuts (Ctrl+Z) work after a drag, even if a panel field had focus
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (target.id !== selected) onSelect(target.id);
    const base = doc;
    const t0 = tfOf(target.tf);
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last = base;
    const move = (ev: PointerEvent) => {
      const q = toFrame(ev);
      let x = t0.x + ((ev.clientX - x0) * q.sx) / W;
      let y = t0.y + ((ev.clientY - y0) * q.sy) / H;
      // snap to centre lines
      if (Math.abs(x) < 0.008) x = 0;
      if (Math.abs(y) < 0.008) y = 0;
      const tf = { ...t0, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
      last = updateClip(base, target.id, { tf: isDefaultTf(tf) ? undefined : tf });
      onLive(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (last !== base) onCommit(last, base);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  let box: string | null = null;
  if (sel) {
    const [sw, sh] = dims(media.get(sel.mediaId));
    const t = tfOf(sel.tf);
    const L = layout(sw, sh, W, H, t);
    const a = (t.rotation * Math.PI) / 180;
    const pts = [
      [L.dst.x, L.dst.y],
      [L.dst.x + L.dst.w, L.dst.y],
      [L.dst.x + L.dst.w, L.dst.y + L.dst.h],
      [L.dst.x, L.dst.y + L.dst.h],
    ].map(([x, y]) => `${L.cx + x * Math.cos(a) - y * Math.sin(a)},${L.cy + x * Math.sin(a) + y * Math.cos(a)}`);
    box = pts.join(' ');
  }

  return (
    <svg
      ref={ref}
      className="pv-overlay"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      onPointerDown={onDown}
      data-testid="preview-overlay"
      style={{ cursor: visible.length ? 'move' : 'default' }}
    >
      {box && <polygon points={box} fill="none" stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeDasharray="6 4" data-testid="tf-box" />}
    </svg>
  );
}
