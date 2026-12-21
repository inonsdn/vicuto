export type MediaKind = 'video' | 'audio';
export type TrackId = string;
export type TrackKind = MediaKind | 'text';

export interface Track {
  id: TrackId;
  name: string;
  kind: TrackKind;
  /** Mutes audio, including linked audio on video tracks. */
  muted: boolean;
  /** If any audio-capable track is soloed, only soloed tracks can sound. */
  solo: boolean;
  /** Hides pictures or text without muting linked audio. */
  hidden: boolean;
  locked: boolean;
  audio?: TrackAudio;
}

export interface TrackAudio {
  volumeDb: number;
  pan: number;
  lowDb: number;
  midDb: number;
  highDb: number;
  gateDb: number | null;
  reduction: number;
  compressor: boolean;
  thresholdDb: number;
  ratio: number;
  voice: boolean;
  duckDb: number;
}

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
  normalizeDb?: number;
  /** Fade lengths in timeline seconds (clamped to the clip duration). */
  fadeIn?: number;
  fadeOut?: number;
  /** Absolute volume in dB at source timestamps. */
  volumeKeys?: VolumeKey[];
  /** Size, position, crop and opacity of a video clip (missing = defaults). */
  tf?: Transform;
  /** Set on text clips; their mediaId is ''. */
  text?: TextStyle;
}

export interface VolumeKey { time: number; db: number }

export type TextAnim = 'none' | 'fade' | 'slide-up' | 'slide-down' | 'slide-left' | 'slide-right' | 'zoom' | 'pop' | 'typewriter' | 'blur';
export type TextMotion = 'none' | 'float' | 'pulse' | 'shake' | 'scroll-up' | 'ticker' | 'spin' | 'wave';

export interface TextStyle {
  content: string;
  font: string;
  /** Size in pixels of a 1080p frame. */
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: 'left' | 'center' | 'right';
  /** Letter spacing in px at 1080p. */
  spacing: number;
  outline: boolean;
  outlineColor: string;
  /** px at 1080p */
  outlineWidth: number;
  shadow: boolean;
  box: boolean;
  boxColor: string;
  /** 0..1 */
  boxOpacity: number;
  /** Centre offset as a fraction of the frame (0 = centred). */
  x: number;
  y: number;
  /** 0..1 */
  opacity: number;
  animIn: TextAnim;
  animOut: TextAnim;
  /** Seconds each in / out animation takes. */
  animDur: number;
  motion: TextMotion;
  /** Motion speed, 0.25..4 (1 = normal). */
  speed: number;
}

export const DEFAULT_TEXT: TextStyle = {
  content: 'Title',
  font: 'Inter',
  size: 96,
  color: '#FFFFFF',
  bold: true,
  italic: false,
  underline: false,
  align: 'center',
  spacing: 0,
  outline: false,
  outlineColor: '#000000',
  outlineWidth: 6,
  shadow: true,
  box: false,
  boxColor: '#000000',
  boxOpacity: 0.6,
  x: 0,
  y: 0,
  opacity: 1,
  animIn: 'fade',
  animOut: 'fade',
  animDur: 0.5,
  motion: 'none',
  speed: 1,
};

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

export interface TimelineMarker {
  id: string;
  time: number;
  name: string;
  color: string;
}

/** The part of the project that undo / redo covers. */
export interface Doc {
  markers?: TimelineMarker[];
  /** Top-most layer first (also the order shown in the timeline). */
  tracks: Track[];
  clips: Clip[];
  /** Manual timeline length in seconds. The real length is max(length, end of last clip). */
  length: number;
  range: Range | null;
}

/** The initial and legacy v1 track layout. IDs are preserved during migration. */
export const DEFAULT_TRACKS: Track[] = [
  { id: 'T2', name: 'Text 2', kind: 'text', muted: false, solo: false, hidden: false, locked: false },
  { id: 'T1', name: 'Text 1', kind: 'text', muted: false, solo: false, hidden: false, locked: false },
  { id: 'V2', name: 'Video 2', kind: 'video', muted: false, solo: false, hidden: false, locked: false },
  { id: 'V1', name: 'Video 1', kind: 'video', muted: false, solo: false, hidden: false, locked: false },
  { id: 'A1', name: 'Audio 1', kind: 'audio', muted: false, solo: false, hidden: false, locked: false },
  { id: 'A2', name: 'Audio 2', kind: 'audio', muted: false, solo: false, hidden: false, locked: false },
];

export const initialTracks = (): Track[] => DEFAULT_TRACKS.map((track) => ({ ...track }));
