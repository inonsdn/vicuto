export type Res = '720' | '1080' | '2160';
export type Quality = 'draft' | 'std' | 'high';

export const RES: Record<Res, { w: number; h: number; label: string }> = {
  '720': { w: 1280, h: 720, label: '720p' },
  '1080': { w: 1920, h: 1080, label: '1080p' },
  '2160': { w: 3840, h: 2160, label: '4K' },
};
const MBPS: Record<Res, number> = { '720': 5, '1080': 10, '2160': 35 };
const QMUL: Record<Quality, number> = { draft: 0.5, std: 1, high: 1.6 };
export const AUDIO_BPS = 192_000;

export function videoBitrate(res: Res, q: Quality) {
  return MBPS[res] * QMUL[q] * 1_000_000;
}

export function estimateMB(seconds: number, res: Res, q: Quality) {
  return Math.max(1, Math.round(((videoBitrate(res, q) + AUDIO_BPS) * seconds) / 8 / 1_000_000));
}
