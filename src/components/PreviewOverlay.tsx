import { useRef } from 'react';
import type { Clip, Doc, MediaItem } from '../types';
import { clipsAt, isLocked, visualClips } from '../lib/timeline';
import { textBox } from '../engine/text';
import { hitClip, layout, tfOf } from '../engine/compose';
import { textAt, transformAt, updateTextAt, updateTransformAt } from '../lib/keyframes';

import { previewSize, settingsOf } from '../lib/projectSettings';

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
  const { w: W, h: H } = previewSize(settingsOf(doc.settings));
  // Hit-test the top-most layer first, using the same paint order as both renders.
  const visible = clipsAt(visualClips(doc.clips, doc.tracks), playhead).reverse();
  const sel = visible.find((c) => c.id === selected) ?? null;

  const toFrame = (e: React.PointerEvent | PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H, sx: W / r.width, sy: H / r.height };
  };

  function onDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const p = toFrame(e);
    const hit = (c: Clip) => {
      if (c.text) {
        const b = textBox(textAt(c, playhead), W, H);
        return Math.abs(p.x - b.cx) <= b.w / 2 && Math.abs(p.y - b.cy) <= b.h / 2;
      }
      const [sw, sh] = dims(media.get(c.mediaId));
      return hitClip(p.x, p.y, sw, sh, W, H, transformAt(c, playhead));
    };
    const target = sel && hit(sel) ? sel : visible.find(hit);
    if (!target || isLocked(doc, target.track)) return;
    e.preventDefault();
    // so keyboard shortcuts (Ctrl+Z) work after a drag, even if a panel field had focus
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (target.id !== selected) onSelect(target.id);
    const base = doc;
    const t0 = target.text ? { ...tfOf(undefined), x: textAt(target, playhead).x, y: textAt(target, playhead).y } : transformAt(target, playhead);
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
      last = target.text ? updateTextAt(base, target.id, playhead, { x: tf.x, y: tf.y }) : updateTransformAt(base, target.id, playhead, { x: tf.x, y: tf.y });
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
  if (sel?.text && !isLocked(doc, sel.track)) {
    const b = textBox(textAt(sel, playhead), W, H);
    const [x0, y0, x1, y1] = [b.cx - b.w / 2, b.cy - b.h / 2, b.cx + b.w / 2, b.cy + b.h / 2];
    box = `${x0},${y0} ${x1},${y0} ${x1},${y1} ${x0},${y1}`;
  } else if (sel && !isLocked(doc, sel.track)) {
    const [sw, sh] = dims(media.get(sel.mediaId));
    const t = transformAt(sel, playhead);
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
      style={{ cursor: visible.some((c) => !isLocked(doc, c.track)) ? 'move' : 'default' }}
    >
      {box && <polygon points={box} fill="none" stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeDasharray="6 4" data-testid="tf-box" />}
    </svg>
  );
}
