import { useEffect, useRef } from 'react';
import { PEAKS_PER_SEC } from '../lib/mediaStore';
import type { Clip } from '../types';
import { clipLen, clipSourceTime, isReversed, hasRamp } from '../lib/retiming';

interface Props {
  peaks: Float32Array | undefined;
  clip?: Clip;
  from: number;
  to: number;
  width: number;
  height: number;
  gain: number;
  color: string;
  bottom?: number;
  /** 'bottom' draws upward from the bottom edge, like Final Cut; 'center' mirrors around the middle */
  anchor?: 'bottom' | 'center';
}

/** Loudness on a dB scale (like Final Cut), so quiet sound is still visible: −48 dB → 0, 0 dB → 1. */
function waveHeight(amp: number): number {
  if (!(amp > 0)) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(amp) + 48) / 48));
}

/** Draws the sound of [from, to) seconds of a source as a mirrored waveform. */
export function Waveform({ peaks, clip, from, to, width, height, gain, color, bottom = 0, anchor = 'bottom' }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cw = Math.max(1, Math.min(4000, Math.round(width)));
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.max(1, Math.round(cw * dpr));
    c.height = Math.max(1, Math.round(height * dpr));
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    if (!peaks || to <= from) return;
    g.fillStyle = color;
    const W = c.width;
    const H = c.height;
    const mid = H / 2;
    const perPx = ((to - from) * PEAKS_PER_SEC) / W;
    const remap = clip && (isReversed(clip) || hasRamp(clip));
    const len = clip ? clipLen(clip) : 0;
    for (let x = 0; x < W; x++) {
      const a = clip && remap ? clipSourceTime(clip, clip.start + x / W * len) * PEAKS_PER_SEC : from * PEAKS_PER_SEC + x * perPx;
      const b = clip && remap ? clipSourceTime(clip, clip.start + (x + 1) / W * len) * PEAKS_PER_SEC : from * PEAKS_PER_SEC + (x + 1) * perPx;
      const i0 = Math.max(0, Math.floor(Math.min(a, b)));
      const i1 = Math.max(i0 + 1, Math.floor(Math.max(a, b)));
      let m = 0;
      for (let i = i0; i < i1 && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
      const h = Math.max(dpr * 0.5, waveHeight(m * gain) * (H - 2));
      g.fillRect(x, anchor === 'bottom' ? H - h : mid - h / 2, 1, h);
    }
  }, [peaks, clip, from, to, cw, height, gain, color, anchor]);
  return <canvas ref={ref} className="wave" style={{ height, bottom }} aria-hidden />;
}
