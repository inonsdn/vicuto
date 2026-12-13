import type { MediaItem } from '../types';

export const DRAG_MIME = 'application/x-cutline-media';
/** The media item being dragged from the bin (dataTransfer can't be read during dragover). */
export const dragState: { media: MediaItem | null } = { media: null };
