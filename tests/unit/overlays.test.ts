import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT, initialTracks, type Doc } from '../../src/types';
import { addText, splitClip, updateText } from '../../src/lib/timeline';
import { addTextLayer, changeTextLayer, moveTextStyle, textLayerOf, textLayers, textTemplate, TEXT_TEMPLATES } from '../../src/lib/textStyles';
import { curveOffset, gradientEndpoints } from '../../src/engine/text';
import { OVERLAY_ASSETS, overlayAsset } from '../../src/engine/overlayAssets';

describe('text and graphic overlays', () => {
  it('has one block for legacy text and normalizes extra styles without mutating the original', () => {
    const old = { ...DEFAULT_TEXT, content: 'Name' };
    expect(textLayers(old)).toHaveLength(1);
    const composite = { ...old, ...addTextLayer(old) };
    expect(textLayers(composite)).toHaveLength(2);
    const patch = changeTextLayer(composite, 1, { color: '#FF0000', asset: 'heart' });
    expect(textLayers({ ...composite, ...patch })[1]).toMatchObject({ color: '#FF0000', asset: 'heart' });
    expect(composite.layers![0].color).not.toBe('#FF0000');
    expect(textLayers(old)[0].content).toBe('Name');
  });
  it('provides authored independent templates and local SVG assets', () => {
    expect(new Set(OVERLAY_ASSETS.map(a => a.id)).size).toBe(OVERLAY_ASSETS.length);
    expect(OVERLAY_ASSETS.some(a => a.group === 'Shapes')).toBe(true);
    expect(overlayAsset('smile')?.details?.length).toBeGreaterThan(1);
    for (const { id } of TEXT_TEMPLATES) {
      const t = textTemplate(id, 'Custom name');
      expect(t.content).toBe('Custom name');
      expect(t.layers?.length).toBeGreaterThanOrEqual(1);
    }
    const lower = textTemplate('name-role', 'Title');
    expect(lower.content).toBe('Your name');
    expect(lower.layers?.[0].size).not.toBe(lower.size);
    expect(lower.layers?.[0].y).toBeGreaterThan(lower.y!);
  });
  it('moves every layer by an identical delta and preserves all styles', () => {
    const st = { ...DEFAULT_TEXT, x: 0.1, y: -0.1, layers: [textLayerOf({ x: -0.3, y: 0.2, asset: 'star' })] };
    const moved = moveTextStyle(st, 0.2, 0);
    expect(moved.x).toBe(0.2);
    expect(moved.layers![0].x).toBeCloseTo(-0.2);
    expect(moved.layers![0].y).toBeCloseTo(0.3);
    expect(moved.layers![0].asset).toBe('star');
  });
  it('creates symmetric curved baselines and gradient endpoints at the chosen angle', () => {
    expect(curveOffset(100, 0, 100)).toBe(-50);
    expect(curveOffset(100, -1, 100)).toBe(50);
    expect(curveOffset(-100, 1, 100)).toBe(-50);
    const [x0, y0, x1, y1] = gradientEndpoints(200, 100, 90);
    expect(x0).toBeCloseTo(0);
    expect(x1).toBeCloseTo(0);
    expect(y0).toBeCloseTo(-50);
    expect(y1).toBeCloseTo(50);
  });
  it('keeps composite styles through timeline updates, split and JSON round-trip', () => {
    const empty: Doc = { length: 60, range: null, tracks: initialTracks(), clips: [] };
    const { doc, id } = addText(empty, 0, textTemplate('callout', 'Check this'));
    const text = doc.clips[0].text!;
    expect(updateText(doc, id, { layers: [...text.layers!] })).toBe(doc);
    const changed = updateText(doc, id, changeTextLayer(text, 1, { asset: 'smile', gradient: true }));
    const split = splitClip(changed, id, 2).doc;
    const restored: Doc = JSON.parse(JSON.stringify(split));
    expect(restored.clips).toHaveLength(2);
    expect(restored.clips.every(c => c.text?.layers?.[0].asset === 'smile' && c.text?.layers?.[0].gradient)).toBe(true);
  });
});
