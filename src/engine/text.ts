import type { TextAnim, TextStyle } from '../types';
import { DEFAULT_TEXT } from '../types';
import type { Ctx2D } from './compose';
import { drawOverlay, overlayAsset } from './overlayAssets';
import { textLayers } from '../lib/textStyles';

/** Fonts bundled with the app (no outside requests). Thai text falls back to Noto Sans Thai. */
export const FONTS: { name: string; label: string }[] = [
  { name: 'Inter', label: 'Inter (clean sans)' },
  { name: 'Kanit', label: 'Kanit (Thai + English)' },
  { name: 'Noto Sans Thai', label: 'Noto Sans Thai' },
  { name: 'Bebas Neue', label: 'Bebas Neue (tall caps)' },
  { name: 'Playfair Display', label: 'Playfair Display (serif)' },
  { name: 'Pacifico', label: 'Pacifico (script)' },
  { name: 'Permanent Marker', label: 'Permanent Marker (marker)' },
  { name: 'JetBrains Mono', label: 'JetBrains Mono (mono)' },
];

export const ANIMS: { id: TextAnim; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'slide-up', label: 'Slide up' },
  { id: 'slide-down', label: 'Slide down' },
  { id: 'slide-left', label: 'Slide left' },
  { id: 'slide-right', label: 'Slide right' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'pop', label: 'Pop' },
  { id: 'typewriter', label: 'Typewriter' },
  { id: 'blur', label: 'Blur' },
];

export const MOTIONS: { id: TextStyle['motion']; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'float', label: 'Float' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'shake', label: 'Shake' },
  { id: 'wave', label: 'Wave (letters)' },
  { id: 'spin', label: 'Spin' },
  { id: 'scroll-up', label: 'Credits roll (bottom to top)' },
  { id: 'ticker', label: 'Ticker (right to left)' },
];

export const textOf = (t: Partial<TextStyle> | undefined): TextStyle => ({ ...DEFAULT_TEXT, ...t });

export function fontSpec(st: TextStyle, px: number): string {
  return `${st.italic ? 'italic ' : ''}${st.bold ? 700 : 400} ${px}px "${st.font}", "Noto Sans Thai", sans-serif`;
}

/** Loads the font (and the Thai fallback) for this text; resolves when the canvas can use it. */
export function loadFont(st: TextStyle): Promise<unknown> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  return Promise.all(textLayers(st).filter(block => !overlayAsset(block.asset)).flatMap(block => {
    const sample = block.content || 'A';
    return [document.fonts.load(fontSpec(block, 40), sample), document.fonts.load(`400 40px "Noto Sans Thai"`, sample)];
  })).catch(() => {});
}
export function fontReady(st: TextStyle): boolean {
  if (typeof document === 'undefined' || !document.fonts) return true;
  try {
    return textLayers(st).every(block => !!overlayAsset(block.asset) || document.fonts.check(fontSpec(block, 40), block.content || 'A'));
  } catch {
    return true;
  }
}

const segmenter = typeof Intl.Segmenter === 'undefined' ? undefined : new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const graphemesOf = (line: string): string[] => segmenter ? Array.from(segmenter.segment(line), p => p.segment) : [...line];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
const backOut = (p: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
};

export interface TextFrame {
  alpha: number;
  /** frame fractions */
  dx: number;
  dy: number;
  scale: number;
  rot: number;
  blur: number;
  /** fraction of characters shown (typewriter) */
  chars: number;
  /** letter wave phase, or null */
  wave: number | null;
}

/** Animation state of a text clip at `local` seconds into a clip of `dur` seconds. */
export function animate(st: TextStyle, local: number, dur: number, blockW = 0, blockH = 0): TextFrame {
  const f: TextFrame = { alpha: 1, dx: 0, dy: 0, scale: 1, rot: 0, blur: 0, chars: 1, wave: null };
  const ad = Math.max(0.05, Math.min(st.animDur, dur / 2));
  const apply = (a: TextAnim, p: number, sign: 1 | -1) => {
    if (a === 'none' || p >= 1) return;
    const e = easeOut(p);
    switch (a) {
      case 'fade':
        f.alpha *= e;
        break;
      case 'slide-up':
        f.dy += sign * (1 - e) * 0.12;
        f.alpha *= e;
        break;
      case 'slide-down':
        f.dy -= sign * (1 - e) * 0.12;
        f.alpha *= e;
        break;
      case 'slide-left':
        f.dx += sign * (1 - e) * 0.2;
        f.alpha *= e;
        break;
      case 'slide-right':
        f.dx -= sign * (1 - e) * 0.2;
        f.alpha *= e;
        break;
      case 'zoom':
        f.scale *= 0.3 + 0.7 * e;
        f.alpha *= e;
        break;
      case 'pop':
        f.scale *= Math.max(0, backOut(p));
        f.alpha *= clamp01(p * 4);
        break;
      case 'typewriter':
        f.chars = Math.min(f.chars, p);
        break;
      case 'blur':
        f.blur = Math.max(f.blur, (1 - e) * 24);
        f.alpha *= e;
        break;
    }
  };
  apply(st.animIn, clamp01(local / ad), 1);
  apply(st.animOut, clamp01((dur - local) / ad), -1);

  const t = local * st.speed;
  switch (st.motion) {
    case 'float':
      f.dy += Math.sin(t * 2) * 0.015;
      break;
    case 'pulse':
      f.scale *= 1 + 0.06 * Math.sin(t * 4);
      break;
    case 'shake':
      f.dx += Math.sin(t * 41) * 0.004;
      f.dy += Math.cos(t * 33) * 0.004;
      break;
    case 'spin':
      f.rot += t * 90;
      break;
    case 'wave':
      f.wave = t * 5;
      break;
    case 'scroll-up': {
      // from just below the frame to just above it over the clip
      const k = dur > 0 ? clamp01(local / dur) : 0;
      const half = 0.5 + blockH / 2;
      f.dy += half - 2 * half * k - st.y;
      break;
    }
    case 'ticker': {
      const k = dur > 0 ? clamp01(local / dur) : 0;
      const half = 0.5 + blockW / 2;
      f.dx += half - 2 * half * k - st.x;
      break;
    }
  }
  return f;
}

interface Measured {
  lines: string[];
  widths: number[];
  w: number;
  h: number;
  px: number;
  lineH: number;
}

function setFont(g: Ctx2D, st: TextStyle, px: number, k: number) {
  g.font = fontSpec(st, px);
  (g as unknown as { letterSpacing: string }).letterSpacing = `${st.spacing * k}px`;
  g.textBaseline = 'middle';
}

function measure(g: Ctx2D, st: TextStyle, H: number): Measured {
  const k = H / 1080;
  const px = Math.max(1, st.size * k);
  if (overlayAsset(st.asset)) return { lines: [], widths: [], w: px, h: px, px, lineH: px };
  setFont(g, st, px, k);
  const lines = (st.content || ' ').split('\n');
  const widths = lines.map((l) => g.measureText(l).width);
  const lineH = px * 1.2;
  return { lines, widths, w: Math.max(1, ...widths), h: lineH * lines.length, px, lineH };
}

let scratch: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
function scratchCtx() {
  if (!scratch) scratch = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4).getContext('2d')! : document.createElement('canvas').getContext('2d')!;
  return scratch;
}

/** Signed quadratic baseline arc; a positive curve arches upward. */
export function curveOffset(curve: number, normalizedX: number, px: number): number {
  const x = Math.max(-1, Math.min(1, normalizedX));
  return Math.max(-100, Math.min(100, curve)) / 100 * px * (x * x - 0.5);
}
export function gradientEndpoints(w: number, h: number, degrees: number) {
  const angle = degrees * Math.PI / 180;
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const half = Math.max(0.01, (Math.abs(dx) * w + Math.abs(dy) * h) / 2);
  return [-dx * half, -dy * half, dx * half, dy * half] as const;
}
function fillOf(g: Ctx2D, st: TextStyle, w: number, h: number): string | CanvasGradient {
  if (!st.gradient) return st.color;
  const color = (value: string | undefined, fallback: string) => /^#[\da-f]{6}$/i.test(value ?? '') ? value! : fallback;
  const grad = g.createLinearGradient(...gradientEndpoints(w, h, st.gradientAngle ?? 0));
  grad.addColorStop(0, color(st.color, '#FFFFFF'));
  grad.addColorStop(1, color(st.gradientColor, '#FF7A59'));
  return grad;
}
function blockBox(st: TextStyle, W: number, H: number) {
  const m = measure(scratchCtx(), st, H);
  const pad = st.box ? m.px * 0.3 : m.px * 0.1;
  const arc = overlayAsset(st.asset) ? 0 : Math.abs(st.curve ?? 0) / 100 * m.px;
  return { cx: W / 2 + st.x * W, cy: H / 2 + st.y * H, w: m.w + pad * 2, h: m.h + pad * 2 + arc };
}
/** Unanimated union of all text and graphic blocks. */
export function textBox(st: TextStyle, W: number, H: number) {
  const boxes = textLayers(st).map(block => blockBox(block, W, H));
  const x0 = Math.min(...boxes.map(b => b.cx - b.w / 2));
  const x1 = Math.max(...boxes.map(b => b.cx + b.w / 2));
  const y0 = Math.min(...boxes.map(b => b.cy - b.h / 2));
  const y1 = Math.max(...boxes.map(b => b.cy + b.h / 2));
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}
export function drawText(g: Ctx2D, stIn: Partial<TextStyle> | undefined, local: number, dur: number, W: number, H: number) {
  for (const st of textLayers(stIn)) drawTextBlock(g, st, local, dur, W, H);
}
function drawTextBlock(g: Ctx2D, st: TextStyle, local: number, dur: number, W: number, H: number) {
  const asset = overlayAsset(st.asset);
  if ((!asset && !st.content.trim()) || st.opacity <= 0) return;
  const k = H / 1080;
  g.save();
  const m = measure(g, st, H);
  const arc = asset ? 0 : Math.abs(st.curve ?? 0) / 100 * m.px;
  const f = animate(st, local, dur, m.w / W, (m.h + arc) / H);
  const alpha = clamp01(st.opacity * f.alpha);
  if (alpha <= 0 || f.scale <= 0) {
    g.restore();
    return;
  }
  g.globalAlpha = alpha;
  g.translate(W / 2 + (st.x + f.dx) * W, H / 2 + (st.y + f.dy) * H);
  if (f.rot) g.rotate((f.rot * Math.PI) / 180);
  if (f.scale !== 1) g.scale(f.scale, f.scale);
  if (f.blur > 0.3) g.filter = `blur(${f.blur * k}px)`;

  if (st.box) {
    const pad = m.px * 0.3;
    g.save();
    g.globalAlpha = alpha * clamp01(st.boxOpacity);
    g.fillStyle = st.boxColor;
    const r = Math.min(m.px * 0.2, 24 * k);
    const x0 = -m.w / 2 - pad;
    const y0 = -(m.h + arc) / 2 - pad;
    g.beginPath();
    if ('roundRect' in g) g.roundRect(x0, y0, m.w + pad * 2, m.h + arc + pad * 2, r);
    else (g as CanvasRenderingContext2D).rect(x0, y0, m.w + pad * 2, m.h + arc + pad * 2);
    g.fill();
    g.restore();
  }

  const total = m.lines.reduce((n, l) => n + graphemesOf(l).length, 0);
  let budget = f.chars >= 1 ? Infinity : Math.floor(total * f.chars);
  const shadow = () => {
    g.shadowColor = 'rgba(0,0,0,0.65)';
    g.shadowBlur = 10 * k;
    g.shadowOffsetY = 4 * k;
  };
  const noShadow = () => {
    g.shadowColor = 'transparent';
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
  };

  const fill = fillOf(g, st, m.w, m.h + arc);
  if (asset) {
    g.fillStyle = fill;
    if (st.shadow) shadow();
    drawOverlay(g, asset, m.px, st.outline ? { color: st.outlineColor, width: st.outlineWidth * k * 2 } : undefined);
    g.restore();
    return;
  }
  m.lines.forEach((line, i) => {
    const chars = graphemesOf(line);
    const shown = budget === Infinity ? chars : chars.slice(0, Math.max(0, budget));
    if (budget !== Infinity) budget -= chars.length;
    if (!shown.length) return;
    const lw = m.widths[i];
    const left = st.align === 'left' ? -m.w / 2 : st.align === 'right' ? m.w / 2 - lw : -lw / 2;
    const y = -m.h / 2 + m.lineH * (i + 0.5);
    g.textAlign = 'left';
    // draw glyph by glyph only when letters move (wave); otherwise whole strings
    const pieces: { s: string; x: number; y: number }[] = [];
    if (f.wave !== null || st.curve) {
      let x = left;
      shown.forEach((ch, j) => {
        const width = g.measureText(ch).width;
        const norm = lw > 0 ? 2 * (x - left + width / 2) / lw - 1 : 0;
        const wave = f.wave === null ? 0 : Math.sin(f.wave + j * 0.55) * m.px * 0.15;
        pieces.push({ s: ch, x, y: y + wave + curveOffset(st.curve ?? 0, norm, m.px) });
        x += width;
      });
    } else pieces.push({ s: shown.join(''), x: left, y });

    if (st.outline && st.outlineWidth > 0) {
      g.lineJoin = 'round';
      g.miterLimit = 2;
      g.lineWidth = st.outlineWidth * k * 2;
      g.strokeStyle = st.outlineColor;
      if (st.shadow) shadow();
      for (const p of pieces) g.strokeText(p.s, p.x, p.y);
      noShadow();
    } else if (st.shadow) shadow();
    g.fillStyle = fill;
    for (const p of pieces) g.fillText(p.s, p.x, p.y);
    noShadow();
    if (st.underline) {
      for (const p of pieces) g.fillRect(p.x, p.y + m.px * 0.5, g.measureText(p.s).width, Math.max(1, m.px * 0.06));
    }
  });
  g.restore();
}
