import type { ProjectAspect, ProjectSettings } from '../types';

export const PROJECT_PRESETS = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '21:9': { width: 2520, height: 1080 },
} as const;
export const PROJECT_FPS = [24, 25, 30, 50, 60] as const;
export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = {
  aspect: '16:9', width: 1920, height: 1080, background: '#000000', fps: 30,
};
export const MAX_PROJECT_DIMENSION = 4096;
export const MIN_PROJECT_DIMENSION = 16;

export function validCustomDimension(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_PROJECT_DIMENSION && value <= MAX_PROJECT_DIMENSION && value % 2 === 0;
}

/** Normalize persisted values, including missing or invalid fields, without trusting imported JSON. */
export function settingsOf(value?: unknown): ProjectSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_PROJECT_SETTINGS };
  const raw = value as Partial<ProjectSettings>;
  const aspect: ProjectAspect = raw.aspect === 'custom' || (typeof raw.aspect === 'string' && Object.hasOwn(PROJECT_PRESETS, raw.aspect))
    ? raw.aspect as ProjectAspect : DEFAULT_PROJECT_SETTINGS.aspect;
  const base = PROJECT_PRESETS['16:9'];
  const dimensions = aspect === 'custom'
    ? {
      width: validCustomDimension(raw.width ?? NaN) ? raw.width! : base.width,
      height: validCustomDimension(raw.height ?? NaN) ? raw.height! : base.height,
    }
    : PROJECT_PRESETS[aspect];
  return {
    aspect,
    ...dimensions,
    background: typeof raw.background === 'string' && /^#[0-9a-f]{6}$/i.test(raw.background) ? raw.background.toLowerCase() : DEFAULT_PROJECT_SETTINGS.background,
    fps: PROJECT_FPS.some((fps) => fps === raw.fps) ? raw.fps! : DEFAULT_PROJECT_SETTINGS.fps,
  };
}

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);

/** Scales both dimensions together, keeping square pixels and even encoder dimensions.
 * Presets keep their exact aspect ratio, including ultrawide. A custom ratio with no
 * small integer factors may need a <=1 pixel rounding adjustment after scaling.
 */
export function scaledDimensions(width: number, height: number, scale: number, max: number): { w: number; h: number } {
  const ratioScale = Math.min(scale, max / Math.max(width, height));
  const div = gcd(width, height);
  const rw = width / div;
  const rh = height / div;
  const step = 2 / gcd(gcd(2, rw), rh);
  const target = Math.floor(div * ratioScale / step + 1e-9) * step;
  // Prefer exact ratios when close to the desired scale; otherwise round each dimension.
  if (target > 0 && target * Math.max(rw, rh) <= max && Math.abs(target / div - ratioScale) < 0.01) {
    return { w: rw * target, h: rh * target };
  }
  const even = (n: number) => Math.max(2, Math.min(max, Math.round(n / 2) * 2));
  return { w: even(width * ratioScale), h: even(height * ratioScale) };
}

export type PreviewQuality = 'full' | 'half' | 'quarter';
export const PREVIEW_SCALE = { full: 1, half: 0.5, quarter: 0.25 } as const;

/** 1280×720 for the initial project, 720×1280 for portrait, preserving project proportions. */
export function previewSize(settings: ProjectSettings, quality: PreviewQuality = 'full'): { w: number; h: number } {
  const scale = PREVIEW_SCALE[quality];
  return scaledDimensions(settings.width, settings.height, scale * Math.min(1, 720 / Math.min(settings.width, settings.height), 1280 / Math.max(settings.width, settings.height)), 1280 * scale);
}
