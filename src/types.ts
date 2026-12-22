export type MediaKind = 'video' | 'audio' | 'image';
export type TrackId = string;
export type TrackKind = Exclude<MediaKind, 'image'> | 'text';

/** Still images are visual media placed on ordinary video tracks. */
export const mediaTrackKind = (kind: MediaKind): TrackKind => kind === 'image' ? 'video' : kind;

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
}

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  /** Seconds, or the default insertion length for a timeless image. */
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
  /** Constant playback rate (0.25..4); absent on legacy projects means 1. Source in/out are unchanged. */
  speed?: number;
  /** Volume in dB, -30..+12. */
  volumeDb: number;
  muted: boolean;
  /** Fade lengths in timeline seconds (clamped to the clip duration). */
  fadeIn?: number;
  fadeOut?: number;
  /** Absolute volume in dB at source timestamps. */
  volumeKeys?: VolumeKey[];
  /** Size, position, crop and opacity of a video clip (missing = defaults). */
  tf?: Transform;
  /** A timeless image with virtual in/out points (not bounded by a media duration). */
  still?: true;
  /** Audio/video pieces selected and moved as a linked pair. */
  linkId?: string;
  /** The audio has been separated; this clip contributes only picture. */
  audioDetached?: boolean;
  /** Numeric transform keyframes at source timestamps (seconds). */
  tfKeys?: Keyframe<Transform>[];
  /** Set on text clips; their mediaId is ''. */
  text?: TextStyle;
  /** Position/opacity keyframes for text, also at source timestamps. */
  textKeys?: Keyframe<TextTransform>[];
}

export interface VolumeKey { time: number; db: number }
export type KeyframeEase = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
export interface Keyframe<T> {
  time: number;
  value: T;
  /** Easing of the segment from this key to the next. */
  ease: KeyframeEase;
}
export type TextTransform = Pick<TextStyle, 'x' | 'y' | 'opacity'>;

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

export type TransitionKind = 'dissolve' | 'dip-black' | 'dip-white' | 'wipe-left' | 'wipe-right' | 'wipe-up' | 'wipe-down' | 'slide' | 'zoom';
export interface Transition {
  leftId: string;
  rightId: string;
  kind: TransitionKind;
  /** Total duration centered on the cut, in timeline seconds. */
  duration: number;
}

export interface Range {
  a: number;
  b: number;
}

export type ProjectAspect = '16:9' | '9:16' | '1:1' | '4:5' | '21:9' | 'custom';

export interface ProjectSettings {
  aspect: ProjectAspect;
  /** Project/master dimensions in pixels; preset dimensions are canonical. */
  width: number;
  height: number;
  background: string;
  fps: number;
}

/** The part of the project that undo / redo covers. */
export interface Doc {
  /** Absent on old documents; settingsOf supplies the default. */
  settings?: ProjectSettings;
  /** Top-most layer first (also the order shown in the timeline). */
  tracks: Track[];
  clips: Clip[];
  /** Manual timeline length in seconds. The real length is max(length, end of last clip). */
  length: number;
  range: Range | null;
  transitions?: Transition[];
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
