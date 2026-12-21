import type { Clip, MediaItem, Track } from '../types';
import type { ExportFormat, ExportAspect, Quality, Res } from './exportOptions';

export interface RenderOptions {
  clips: Clip[];
  tracks: Track[];
  media: MediaItem[];
  from: number;
  to: number;
  res: Res;
  fps: number;
  quality: Quality;
  format?: ExportFormat;
  aspect?: ExportAspect;
  destination?: FileSystemFileHandle;
}
export interface ExportOptions extends RenderOptions {
  onProgress: (frame: number, frames: number) => void;
  signal: AbortSignal;
}
export interface RenderResult {
  blob: Blob;
  videoCodec: string;
  tempName?: string;
  saved?: boolean;
}
export type WorkerRequest = { type: 'render'; options: RenderOptions; files: Map<string, File> } | { type: 'cancel' };
export type WorkerReply = { type: 'progress'; frame: number; frames: number } |
  { type: 'done'; result: RenderResult } | { type: 'error'; message: string; name: string };
