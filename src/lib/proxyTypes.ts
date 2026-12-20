/** Proxy files are temporary, video-only previews. Source time zero is always proxy timestamp zero. */
export interface ProxyRequest {
  file: File;
  origin: number;
  duration: number;
  width: number;
  height: number;
}
export type ProxyResult = { buffer: ArrayBuffer; width: number; height: number } | { error: string };
