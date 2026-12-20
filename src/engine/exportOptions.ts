import type { ProjectSettings } from '../types';
import { scaledDimensions, settingsOf } from '../lib/projectSettings';

export type Res = '720' | '1080' | '2160';
export type Quality = 'draft' | 'std' | 'high';

export const RES: Record<Res, { w: number; h: number; label: string }> = {
  '720': { w: 1280, h: 720, label: '720p' },
  '1080': { w: 1920, h: 1080, label: '1080p' },
  '2160': { w: 3840, h: 2160, label: '4K' },
};
/** Resolution tiers are relative to the project master. The 1080p/Project tier
 * preserves exact project dimensions, including custom and portrait canvases. */
export function exportDimensions(res: Res, value?: ProjectSettings): { w: number; h: number; label: string } {
  const settings = settingsOf(value);
  const scale = res === '720' ? 2 / 3 : res === '2160' ? 2 : 1;
  return { ...scaledDimensions(settings.width, settings.height, scale, 4096), label: settings.aspect === 'custom' ? (res === '1080' ? 'Project size' : res === '720' ? '2/3 size' : '2× size (up to 4096)') : RES[res].label };
}

const MBPS: Record<Res, number> = { '720': 5, '1080': 10, '2160': 35 };
const QMUL: Record<Quality, number> = { draft: 0.5, std: 1, high: 1.6 };
export const AUDIO_BPS = 192_000;

export function videoBitrate(res: Res, q: Quality) {
  return MBPS[res] * QMUL[q] * 1_000_000;
}

export function estimateMB(seconds: number, res: Res, q: Quality) {
  return Math.max(1, Math.round(((videoBitrate(res, q) + AUDIO_BPS) * seconds) / 8 / 1_000_000));
}
