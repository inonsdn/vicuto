import { useEffect, useRef } from 'react';
import { PEAKS_PER_SEC } from '../lib/mediaStore';

interface Props {
  peaks: Float32Array | undefined;
  from: number;
  to: number;
  width: number;
  height: number;
  gain: number;
  color: string;
  bottom?: number;
}

/** Draws the sound of [from, to) seconds of a source as a mirrored waveform. */
export function Waveform({ peaks, from, to, width, height, gain, color, bottom = 0 }: Props) {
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
    for (let x = 0; x < W; x++) {
      const i0 = Math.floor(from * PEAKS_PER_SEC + x * perPx);
      const i1 = Math.max(i0 + 1, Math.floor(from * PEAKS_PER_SEC + (x + 1) * perPx));
      let m = 0;
      for (let i = i0; i < i1 && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
      const a = Math.min(1, m * gain);
      const h = Math.max(dpr * 0.5, a * (H - 2));
      g.fillRect(x, mid - h / 2, 1, h);
    }
  }, [peaks, from, to, cw, height, gain, color]);
  return <canvas ref={ref} className="wave" style={{ height, bottom }} aria-hidden />;
}
