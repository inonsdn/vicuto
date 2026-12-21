export type Res = '720' | '1080' | '2160';
export type ExportFormat = 'mp4' | 'webm' | 'wav' | 'm4a';
export type ExportAspect = 'landscape' | 'portrait' | 'square';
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

export const FORMATS: Record<ExportFormat, { label: string; mime: string; description: string }> = {
  mp4: { label: 'MP4', mime: 'video/mp4', description: 'MP4 · H.264 (when supported) · AAC' },
  webm: { label: 'WebM', mime: 'video/webm', description: 'WebM · VP9 · Opus' },
  wav: { label: 'WAV', mime: 'audio/wav', description: 'WAV · 48 kHz stereo PCM' },
  m4a: { label: 'M4A', mime: 'audio/mp4', description: 'M4A · AAC' },
};
export const isAudioOnly = (format: ExportFormat) => format === 'wav' || format === 'm4a';
export function exportDimensions(res: Res, aspect: ExportAspect = 'landscape') {
  const { w, h } = RES[res];
  return aspect === 'portrait' ? { w: h, h: w } : aspect === 'square' ? { w: h, h } : { w, h };
}
export const PRESETS = [
  { name: 'YouTube 1080p', res: '1080', aspect: 'landscape', fps: 30 },
  { name: 'TikTok / Reels 9:16', res: '1080', aspect: 'portrait', fps: 30 },
  { name: 'Instagram 1:1', res: '1080', aspect: 'square', fps: 30 },
] as const;
export function estimateExportMB(seconds: number, res: Res, q: Quality, format: ExportFormat) {
  return isAudioOnly(format) ? Math.max(1, Math.ceil(seconds * (format === 'wav' ? 48000 * 4 : AUDIO_BPS / 8) / 1e6)) : estimateMB(seconds, res, q);
}
export function secondsRemaining(elapsed: number, done: number, total: number): number | null {
  return done <= 0 || total <= 0 || elapsed < 0 ? null : Math.max(0, Math.ceil(elapsed * (total - done) / done));
}
