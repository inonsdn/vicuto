import type { TextLayer, TextStyle } from '../types';
import { DEFAULT_TEXT } from '../types';

export function textLayerOf(style?: Partial<TextStyle>): TextLayer {
  const { layers: _layers, ...layer } = { ...DEFAULT_TEXT, ...style };
  return layer;
}
export function textLayers(style?: Partial<TextStyle>): TextLayer[] {
  return [textLayerOf(style), ...(style?.layers ?? []).map(textLayerOf)];
}
export function changeTextLayer(style: TextStyle, index: number, patch: Partial<TextLayer>): Partial<TextStyle> {
  if (index === 0) return patch;
  const layers = style.layers ?? [];
  if (index < 1 || index > layers.length) return {};
  return { layers: layers.map((layer, i) => i === index - 1 ? { ...layer, ...patch } : layer) };
}
export function addTextLayer(style: TextStyle): Partial<TextStyle> {
  const layers = style.layers ?? [];
  const y = Math.min(0.42, Math.max(-0.42, style.y + (style.y > 0.2 ? -1 : 1) * 0.15 * (layers.length + 1)));
  return { layers: [...layers, textLayerOf({ content: 'New text', size: 60, y })] };
}
export function moveTextStyle(style: TextStyle, x: number, y: number): Partial<TextStyle> {
  const dx = x - style.x, dy = y - style.y;
  return { x, y, ...(style.layers?.length ? { layers: style.layers.map(layer => ({
    ...layer, x: layer.x + dx, y: layer.y + dy,
  })) } : {}) };
}
type TemplateId = 'name-role' | 'chapter' | 'callout' | 'breaking';
export const TEXT_TEMPLATES: readonly { id: TemplateId; label: string }[] = [
  { id: 'name-role', label: 'Name + role' },
  { id: 'chapter', label: 'Chapter title' },
  { id: 'callout', label: 'Callout' },
  { id: 'breaking', label: 'News lower third' },
];
export function textTemplate(id: TemplateId, content: string): Partial<TextStyle> {
  const custom = content && content !== DEFAULT_TEXT.content ? content : null;
  const main = (p: Partial<TextLayer>, layers: TextLayer[]): TextStyle => ({ ...textLayerOf(p), layers });
  switch (id) {
    case 'name-role':
      return main({
        content: custom ?? 'Your name', font: 'Inter', size: 68, x: -0.22, y: 0.26,
        box: true, boxColor: '#172033', boxOpacity: 0.94, shadow: false,
        animIn: 'slide-right', animOut: 'fade', align: 'left',
      }, [textLayerOf({
        content: 'Role · Organization', font: 'Inter', size: 36, bold: false, color: '#BFE8FF',
        x: -0.22, y: 0.36, box: true, boxColor: '#172033', boxOpacity: 0.94,
        shadow: false, align: 'left', animIn: 'slide-right', animOut: 'fade',
      })]);
    case 'chapter':
      return main({
        content: custom ?? 'Chapter title', font: 'Bebas Neue', size: 150, color: '#FFFFFF',
        gradient: true, gradientColor: '#FBBF24', gradientAngle: 90,
        animIn: 'pop', animOut: 'fade', y: 0.05,
      }, [textLayerOf({ content: 'CHAPTER 01', font: 'Inter', size: 42, color: '#FBBF24', spacing: 8, y: -0.14, animIn: 'fade' })]);
    case 'callout':
      return main({
        content: custom ?? 'Take note', font: 'Inter', size: 78, y: 0.08,
        box: true, boxColor: '#172033', boxOpacity: 0.85, shadow: false,
      }, [textLayerOf({
        content: '', asset: 'sparkles', size: 140, color: '#FBBF24', y: -0.1, animIn: 'pop',
      })]);
    case 'breaking':
      return main({
        content: custom ?? 'Latest headline', font: 'Inter', size: 58, x: -0.15, y: 0.32,
        box: true, boxColor: '#121827', boxOpacity: 0.98, shadow: false, animIn: 'slide-up',
      }, [textLayerOf({
        content: 'NEWS', font: 'Inter', size: 34, x: -0.34, y: 0.22,
        box: true, boxColor: '#DC2626', boxOpacity: 1, shadow: false, animIn: 'slide-up',
      })]);
  }
}
