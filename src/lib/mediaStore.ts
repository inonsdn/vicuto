/**
 * Runtime-only data for media items: the File, an object URL, decoded audio,
 * waveform peaks and a thumbnail. Nothing here is saved to localStorage.
 */
export interface MediaRuntime {
  file: File;
  url: string;
  thumb?: string;
  /** Decoded, immutable first frame of an imported still image. */
  image?: ImageBitmap;
  audio?: AudioBuffer | null; // null = decoded, no sound
  peaks?: Float32Array; // max |sample| per 1/PEAKS_PER_SEC s
  audioPromise?: Promise<AudioBuffer | null>;
}

export const PEAKS_PER_SEC = 100;

const store = new Map<string, MediaRuntime>();
const listeners = new Set<() => void>();
let version = 0;

export const mediaStore = {
  get: (id: string) => store.get(id),
  set(id: string, rt: MediaRuntime) {
    const old = store.get(id);
    if (old && old.url !== rt.url) URL.revokeObjectURL(old.url);
    if (old?.image !== rt.image) old?.image?.close();
    store.set(id, rt);
    this.bump();
  },
  patch(id: string, p: Partial<MediaRuntime>) {
    const old = store.get(id);
    if (!old) return;
    store.set(id, { ...old, ...p });
    this.bump();
  },
  delete(id: string) {
    const old = store.get(id);
    if (old) URL.revokeObjectURL(old.url);
    old?.image?.close();
    store.delete(id);
    this.bump();
  },
  clear() {
    for (const item of store.values()) { URL.revokeObjectURL(item.url); item.image?.close(); }
    store.clear();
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
