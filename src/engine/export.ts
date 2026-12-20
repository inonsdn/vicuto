import { mediaStore } from '../lib/mediaStore';
import type { ExportOptions, RenderResult, WorkerReply, WorkerRequest } from './exportTypes';
export type { ExportOptions } from './exportTypes';

/** The UI sends immutable File handles, never decoded audio/video buffers, to a dedicated worker. */
export function exportMp4(options: ExportOptions): Promise<RenderResult> {
  const { onProgress, signal, ...render } = options;
  if (signal.aborted) return Promise.reject(new DOMException('Export cancelled', 'AbortError'));
  const files = new Map(render.media.flatMap(m => {
    const rt = mediaStore.get(m.id);
    return rt ? [[m.id, rt.file] as const] : [];
  }));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const abort = () => {
      worker.postMessage({ type: 'cancel' } satisfies WorkerRequest);
      // Normally the worker closes encoders and aborts the target itself.
      timer = setTimeout(() => { finish(); reject(new DOMException('Export cancelled', 'AbortError')); }, 10_000);
    };
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      switch (e.data.type) {
        case 'progress': if (!signal.aborted) onProgress(e.data.frame, e.data.frames); break;
        case 'done': {
          const result = e.data.result;
          finish();
          if (signal.aborted) {
            if (result.tempName) void removeExportTemp(result.tempName);
            reject(new DOMException('Export cancelled', 'AbortError'));
          } else resolve(result);
          break;
        }
        case 'error': {
          finish();
          const err = new Error(e.data.message);
          err.name = signal.aborted ? 'AbortError' : e.data.name;
          reject(err);
          break;
        }
      }
    };
    worker.onerror = e => { finish(); reject(new Error(e.message || 'The export worker failed.')); };
    try { worker.postMessage({ type: 'render', options: render, files } satisfies WorkerRequest); }
    catch (e) { finish(); reject(e); }
  });
}
export async function removeExportTemp(name: string) {
  if (!name.startsWith('cutline-export-')) return;
  try { const root = await navigator.storage.getDirectory(); await root.removeEntry(name); } catch { /* already gone */ }
}
