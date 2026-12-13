import { describe, expect, it } from 'vitest';
import { hitClip, isDefaultTf, layout, tfOf } from '../../src/engine/compose';

describe('clip transform layout', () => {
  it('default fits and centres (letterbox for 4:3)', () => {
    const L = layout(640, 480, 1280, 720, tfOf(undefined));
    expect(L.w).toBeCloseTo(960);
    expect(L.h).toBeCloseTo(720);
    expect([L.cx, L.cy]).toEqual([640, 360]);
    expect(L.dst).toEqual({ x: -480, y: -360, w: 960, h: 720 });
  });
  it('scale, position and crop', () => {
    const L = layout(1920, 1080, 1280, 720, tfOf({ scale: 0.5, x: 0.25, y: -0.25, cropL: 0.1, cropT: 0.2 }));
    expect([L.w, L.h]).toEqual([640, 360]);
    expect([L.cx, L.cy]).toEqual([960, 180]);
    expect(L.src.x).toBeCloseTo(192);
    expect(L.src.y).toBeCloseTo(216);
    expect(L.src.w).toBeCloseTo(1728);
    expect(L.dst.x).toBeCloseTo(-320 + 64);
    expect(L.dst.w).toBeCloseTo(576);
  });
  it('crop on both sides never goes past the whole picture', () => {
    const L = layout(100, 100, 100, 100, tfOf({ cropL: 0.7, cropR: 0.7 }));
    expect(L.src.w).toBeCloseTo(0);
  });
  it('hit test follows position, crop and rotation', () => {
    const tf = { scale: 0.5, x: 0.25 };
    expect(hitClip(960, 360, 1920, 1080, 1280, 720, tf)).toBe(true);
    expect(hitClip(300, 360, 1920, 1080, 1280, 720, tf)).toBe(false);
    expect(hitClip(650, 360, 1920, 1080, 1280, 720, { ...tf, cropL: 0.2 })).toBe(false);
    // rotated 90°: a 640×360 box becomes 360 tall... 640 tall
    expect(hitClip(960, 360 + 300, 1920, 1080, 1280, 720, { ...tf, rotation: 90 })).toBe(true);
    expect(hitClip(960 + 300, 360, 1920, 1080, 1280, 720, { ...tf, rotation: 90 })).toBe(false);
  });
  it('isDefaultTf', () => {
    expect(isDefaultTf(undefined)).toBe(true);
    expect(isDefaultTf({ scale: 1 })).toBe(true);
    expect(isDefaultTf({ opacity: 0.5 })).toBe(false);
  });
});
