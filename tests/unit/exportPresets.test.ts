import { describe, expect, it } from 'vitest';
import { exportDimensions, estimateExportMB, isAudioOnly, secondsRemaining } from '../../src/engine/exportOptions';
describe('export presets and progress', () => {
  it('sets explicit dimensions for landscape, portrait and square', () => {
    expect(exportDimensions('1080')).toEqual({ w: 1920, h: 1080 });
    expect(exportDimensions('1080', 'portrait')).toEqual({ w: 1080, h: 1920 });
    expect(exportDimensions('1080', 'square')).toEqual({ w: 1080, h: 1080 });
  });
  it('estimates audio-only size without video bitrate and guards empty progress', () => {
    expect(isAudioOnly('wav')).toBe(true);
    expect(estimateExportMB(10, '2160', 'high', 'wav')).toBe(2);
    expect(estimateExportMB(60, '720', 'draft', 'm4a')).toBe(2);
    expect(secondsRemaining(4, 20, 100)).toBe(16);
    expect(secondsRemaining(4, 0, 100)).toBeNull();
    expect(secondsRemaining(4, 100, 100)).toBe(0);
  });
});
