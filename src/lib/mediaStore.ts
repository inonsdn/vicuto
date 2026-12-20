/**
 * Runtime-only data for media items: the File, an object URL, decoded audio,
 * waveform peaks and a thumbnail. Nothing here is saved to localStorage.
 */
export interface MediaRuntime {
  file: File;
  url: string;
  thumb?: string;
  audio?: AudioBuffer | null; // null = decoded, no sound
  peaks?: Float32Array; // max |sample| per 1/PEAKS_PER_SEC s
  audioPromise?: Promise<AudioBuffer | null>;
  /** Preview-only, silent low-resolution video; never used as an export source. */
  proxy?: { url: string; width: number; height: number };
  proxyStatus?: 'queued' | 'generating' | 'ready' | 'unavailable';
  cancelProxy?: () => void;
}

export const PEAKS_PER_SEC = 100;

const store = new Map<string, MediaRuntime>();
const listeners = new Set<() => void>();
let version = 0;

export const mediaStore = {
  get: (id: string) => store.get(id),
  set(id: string, rt: MediaRuntime) {
    const old = store.get(id);
    if (old && old.url !== rt.url) {
      old.cancelProxy?.();
      if (old.proxy) URL.revokeObjectURL(old.proxy.url);
      URL.revokeObjectURL(old.url);
    }
    store.set(id, rt);
    this.bump();
  },
  patch(id: string, p: Partial<MediaRuntime>) {
    const old = store.get(id);
    if (!old) return;
    if ('proxy' in p && old.proxy && old.proxy.url !== p.proxy?.url) URL.revokeObjectURL(old.proxy.url);
    store.set(id, { ...old, ...p });
    this.bump();
  },
  delete(id: string) {
    const old = store.get(id);
    if (old) {
      old.cancelProxy?.();
      if (old.proxy) URL.revokeObjectURL(old.proxy.url);
      URL.revokeObjectURL(old.url);
    }
    store.delete(id);
    this.bump();
  },
  bump() {
    version++;
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  version: () => version,
};
