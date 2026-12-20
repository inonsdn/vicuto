import { describe, expect, it } from 'vitest';
import type { MediaItem } from '../../src/types';
import { isProxyCandidate, proxyDimensions } from '../../src/lib/proxy';
import { previewSize, settingsOf } from '../../src/lib/projectSettings';

const file: MediaItem = { id: '4k', name: '4k.mp4', kind: 'video', duration: 1, width: 3840, height: 2160, hasAudio: false, meta: '4K', size: 100, available: true };
describe('preview quality and proxy eligibility', () => {
  it('only transcodes 4K video including portrait and DCI', () => {
    expect(isProxyCandidate(file)).toBe(true);
    expect(isProxyCandidate({ ...file, width: 2160, height: 3840 })).toBe(true);
    expect(isProxyCandidate({ ...file, width: 4096, height: 1716 })).toBe(true);
    expect(isProxyCandidate({ ...file, width: 1920, height: 1080 })).toBe(false);
    expect(isProxyCandidate({ ...file, kind: 'audio' })).toBe(false);
    expect(isProxyCandidate({ ...file, width: undefined })).toBe(false);
  });

  it('uses low-resolution, aspect-preserving even proxy dimensions', () => {
    expect(proxyDimensions(3840, 2160)).toEqual({ w: 1280, h: 720 });
    expect(proxyDimensions(2160, 3840)).toEqual({ w: 720, h: 1280 });
    const dci = proxyDimensions(4096, 2160);
    expect(dci.w).toBeLessThanOrEqual(1280);
    expect(dci.w / dci.h).toBeCloseTo(4096 / 2160, 2);
  });

  it('reduces preview pixels only, not project dimensions', () => {
    const settings = settingsOf();
    expect(previewSize(settings, 'full')).toEqual({ w: 1280, h: 720 });
    expect(previewSize(settings, 'half')).toEqual({ w: 640, h: 360 });
    expect(previewSize(settings, 'quarter')).toEqual({ w: 320, h: 180 });
    expect(previewSize(settingsOf({ aspect: '9:16' }), 'quarter')).toEqual({ w: 180, h: 320 });
    expect(settings.width).toBe(1920);
    expect(settings.height).toBe(1080);
  });
});
