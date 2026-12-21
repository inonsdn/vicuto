import { describe, expect, it } from 'vitest';
import type { Doc } from '../../src/types';
import { DEFAULT_TEXT, initialTracks } from '../../src/types';
import { TEXT_IN, addText, clipEnd, removeRange, trimEnd, trimStart, updateText } from '../../src/lib/timeline';
import { animate, textOf } from '../../src/engine/text';

const empty: Doc = { tracks: initialTracks(), clips: [], length: 60, range: null };

describe('text clips', () => {
  it('adds a 5 s text at the playhead on Text 1, then Text 2 when Text 1 is busy', () => {
    let r = addText(empty, 3);
    const a = r.doc.clips[0];
    expect([a.track, a.start, clipEnd(a), a.mediaId]).toEqual(['T1', 3, 8, '']);
    expect(a.text?.content).toBe(DEFAULT_TEXT.content);
    r = addText(r.doc, 5);
    expect(r.doc.clips[1].track).toBe('T2');
    r = addText(r.doc, 20);
    expect(r.doc.clips[2].track).toBe('T1');
  });
  it('can be extended on both sides and cut with the range tool', () => {
    const r = addText(empty, 10);
    let d = trimStart(r.doc, r.id, 2);
    expect(d.clips[0].start).toBe(2);
    expect(d.clips[0].in).toBe(TEXT_IN - 8);
    d = trimEnd(d, r.id, 40, Infinity);
    expect(clipEnd(d.clips[0])).toBe(40);
    d = removeRange(d, ['T1'], 10, 12);
    expect(d.clips).toHaveLength(2);
    expect(d.clips.every((c) => c.text?.content === DEFAULT_TEXT.content)).toBe(true);
  });
  it('updateText changes the style and returns the same doc when nothing changes', () => {
    const r = addText(empty, 0);
    const d = updateText(r.doc, r.id, { color: '#FF0000', bold: false });
    expect(d.clips[0].text?.color).toBe('#FF0000');
    expect(updateText(d, r.id, { color: '#FF0000' })).toBe(d);
  });
});

describe('text animation', () => {
  const st = (p: Partial<typeof DEFAULT_TEXT>) => textOf({ animIn: 'none', animOut: 'none', ...p });
  it('fade in and out', () => {
    expect(animate(st({ animIn: 'fade', animDur: 1 }), 0, 5).alpha).toBe(0);
    expect(animate(st({ animIn: 'fade', animDur: 1 }), 1, 5).alpha).toBe(1);
    expect(animate(st({ animOut: 'fade', animDur: 1 }), 5, 5).alpha).toBe(0);
    expect(animate(st({ animOut: 'fade', animDur: 1 }), 2, 5).alpha).toBe(1);
  });
  it('typewriter shows characters over time', () => {
    expect(animate(st({ animIn: 'typewriter', animDur: 2 }), 1, 5).chars).toBeCloseTo(0.5);
  });
  it('slide-up starts below and ends in place', () => {
    expect(animate(st({ animIn: 'slide-up', animDur: 1 }), 0, 5).dy).toBeGreaterThan(0.1);
    expect(animate(st({ animIn: 'slide-up', animDur: 1 }), 1, 5).dy).toBe(0);
  });
  it('ticker crosses the frame and is centred halfway; credits roll goes bottom to top', () => {
    const t = st({ motion: 'ticker' });
    expect(animate(t, 0, 4, 0.2, 0.1).dx).toBeCloseTo(0.6);
    expect(animate(t, 2, 4, 0.2, 0.1).dx).toBeCloseTo(0);
    expect(animate(t, 4, 4, 0.2, 0.1).dx).toBeCloseTo(-0.6);
    const c = st({ motion: 'scroll-up', y: 0.2 });
    expect(animate(c, 0, 10, 0.2, 0.4).dy + 0.2).toBeCloseTo(0.7);
    expect(animate(c, 10, 10, 0.2, 0.4).dy + 0.2).toBeCloseTo(-0.7);
  });
  it('in/out time is capped at half the clip', () => {
    expect(animate(st({ animIn: 'fade', animDur: 5 }), 1, 2).alpha).toBe(1);
  });
});
