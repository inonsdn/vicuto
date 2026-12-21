import type { OverlayAssetId } from '../types';
import type { Ctx2D } from './compose';

export interface OverlayAsset {
  id: Exclude<OverlayAssetId, 'none'>;
  label: string;
  group: 'Shapes' | 'Stickers';
  color: string;
  /** Original SVG vector art in the viewBox 0 0 100 100. */
  path: string;
  details?: readonly { path: string; color: string }[];
}
export const OVERLAY_ASSETS: readonly OverlayAsset[] = [
  { id: 'rectangle', label: 'Rounded rectangle', group: 'Shapes', color: '#3B82F6', path: 'M16 18H84Q94 18 94 28V72Q94 82 84 82H16Q6 82 6 72V28Q6 18 16 18Z' },
  { id: 'circle', label: 'Circle', group: 'Shapes', color: '#34D399', path: 'M50 4A46 46 0 1 0 50 96A46 46 0 1 0 50 4Z' },
  { id: 'triangle', label: 'Triangle', group: 'Shapes', color: '#FBBF24', path: 'M50 6L96 90H4Z' },
  { id: 'arrow', label: 'Arrow', group: 'Shapes', color: '#F97316', path: 'M8 34H56V12L94 50L56 88V66H8Z' },
  { id: 'star', label: 'Star', group: 'Stickers', color: '#FACC15', path: 'M50 4L63 35L97 38L71 60L79 93L50 75L21 93L29 60L3 38L37 35Z' },
  { id: 'heart', label: 'Heart', group: 'Stickers', color: '#F43F5E', path: 'M50 91C42 82 4 57 4 32C4 7 34 1 50 23C66 1 96 7 96 32C96 57 58 82 50 91Z' },
  { id: 'check', label: 'Check mark', group: 'Stickers', color: '#22C55E', path: 'M5 52L20 37L41 58L80 14L96 29L42 88Z' },
  { id: 'smile', label: 'Smiling face emoji', group: 'Stickers', color: '#FBBF24', path: 'M50 4A46 46 0 1 0 50 96A46 46 0 1 0 50 4Z',
    details: [
      { path: 'M35 30A7 10 0 1 0 35 50A7 10 0 1 0 35 30Z M65 30A7 10 0 1 0 65 50A7 10 0 1 0 65 30Z', color: '#422006' },
      { path: 'M23 58Q50 72 77 58Q72 82 50 82Q28 82 23 58Z', color: '#422006' },
      { path: 'M38 77Q50 67 62 77Q50 85 38 77Z', color: '#FB7185' },
    ] },
  { id: 'sparkles', label: 'Sparkles', group: 'Stickers', color: '#C084FC', path: 'M34 2L42 31L72 40L42 49L34 79L25 49L0 40L25 31Z M78 51L83 66L99 71L83 76L78 93L73 76L57 71L73 66Z' },
];
export const overlayAsset = (id: OverlayAssetId | undefined) => OVERLAY_ASSETS.find(a => a.id === id);
const paths = new Map<string, Path2D>();
function svgPath(data: string): Path2D {
  let path = paths.get(data);
  if (!path) {
    path = new Path2D(data);
    paths.set(data, path);
  }
  return path;
}
/** Rasterizes the authored SVG paths directly in preview and export. */
export function drawOverlay(g: Ctx2D, asset: OverlayAsset, size: number, stroke?: { color: string; width: number }) {
  g.save();
  // Transform the vector geometry, not the context: gradients are already defined
  // in the text block's pixel coordinates and must not scale a second time.
  const matrix = new DOMMatrix([size / 100, 0, 0, size / 100, -size / 2, -size / 2]);
  const pathOf = (data: string) => {
    const path = new Path2D();
    path.addPath(svgPath(data), matrix);
    return path;
  };
  const body = pathOf(asset.path);
  if (stroke && stroke.width > 0) {
    g.lineJoin = 'round';
    g.lineWidth = stroke.width;
    g.strokeStyle = stroke.color;
    g.stroke(body);
  }
  g.fill(body);
  g.shadowColor = 'transparent';
  for (const part of asset.details ?? []) {
    g.fillStyle = part.color;
    g.fill(pathOf(part.path));
  }
  g.restore();
}
