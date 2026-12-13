export type MediaKind = 'video' | 'audio';
export type TrackId = 'V2' | 'V1' | 'A1' | 'A2';

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  /** Seconds. */
  duration: number;
  /**
   * The file's first timestamp in seconds (0 for most files; phones, cameras and cut files can start later).
   * Source time t of a clip is at origin + t inside the file.
   */
  origin?: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  /** Short description for the bin, e.g. "1920×1080" or "WAV · from URL". */
  meta: string;
  /** File size in bytes, used to relink files after a reload. */
  size: number;
  /** MIME type of the file. */
  mime?: string;
  /** Set when the audio came from "Import audio from URL", so it can be fetched again after a reload. */
  sourceUrl?: string;
  /** False after a reload until the user picks the file again. */
  available: boolean;
}

export interface Clip {
  id: string;
  mediaId: string;
  track: TrackId;
  /** Position on the timeline, seconds. */
  start: number;
  /** Source in point, seconds. */
  in: number;
  /** Source out point, seconds. */
  out: number;
  /** Volume in dB, -30..+12. */
  volumeDb: number;
  muted: boolean;
  /** Size, position, crop and opacity of a video clip (missing = defaults). */
  tf?: Transform;
}

/** Like Final Cut's Transform / Crop / Compositing. */
export interface Transform {
  /** Offset of the centre, as a fraction of the frame width / height (0 = centred). */
  x: number;
  y: number;
  /** 1 = fit the frame. */
  scale: number;
  /** Degrees, clockwise. */
  rotation: number;
  /** Fractions of the picture cut from each edge (0..1). */
  cropL: number;
  cropR: number;
  cropT: number;
  cropB: number;
  /** 0..1 */
  opacity: number;
}

export const DEFAULT_TF: Transform = { x: 0, y: 0, scale: 1, rotation: 0, cropL: 0, cropR: 0, cropT: 0, cropB: 0, opacity: 1 };

export interface Range {
  a: number;
  b: number;
}

/** The part of the project that undo / redo covers. */
export interface Doc {
  clips: Clip[];
  /** Manual timeline length in seconds. The real length is max(length, end of last clip). */
  length: number;
  range: Range | null;
}

export const TRACKS: { id: TrackId; name: string; kind: MediaKind }[] = [
  { id: 'V2', name: 'Video 2', kind: 'video' },
  { id: 'V1', name: 'Video 1', kind: 'video' },
  { id: 'A1', name: 'Audio 1', kind: 'audio' },
  { id: 'A2', name: 'Audio 2', kind: 'audio' },
];

export const trackKind = (t: TrackId): MediaKind => (t[0] === 'V' ? 'video' : 'audio');
