import type { MediaItem } from '../types';
import { mediaStore } from './mediaStore';
import { scaledDimensions } from './projectSettings';
import type { ProxyRequest, ProxyResult } from './proxyTypes';

export function isProxyCandidate(item: MediaItem): boolean {
  const w = item.width ?? 0, h = item.height ?? 0;
  // Includes DCI 4K, UHD and portrait 4K footage.
  return item.kind === 'video' && Math.max(w, h) >= 3840 && Math.min(w, h) > 0;
}

export function proxyDimensions(width: number, height: number) {
  return scaledDimensions(width, height, Math.min(1, 720 / Math.min(width, height)), 1280);
}

interface Job {
  id: string;
  file: File;
  request: ProxyRequest;
}
const queue: Job[] = [];
let active: { job: Job; worker: Worker } | null = null;
let nextTimer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
  if (active || nextTimer !== undefined || !queue.length) return;
  // Job startup is asynchronous, so importing a file never waits on transcoding.
  nextTimer = setTimeout(() => {
    nextTimer = undefined;
    startNext();
  }, 0);
}

function current(job: Job) {
  return mediaStore.get(job.id)?.file === job.file;
}

function finish(job: Job, result: ProxyResult) {
  if (active?.job !== job) return;
  active.worker.terminate();
  active = null;
  if (current(job)) {
    if ('buffer' in result) {
      const url = URL.createObjectURL(new Blob([result.buffer], { type: 'video/mp4' }));
      mediaStore.patch(job.id, {
        proxy: { url, width: result.width, height: result.height },
        proxyStatus: 'ready', cancelProxy: undefined,
      });
    } else mediaStore.patch(job.id, { proxyStatus: 'unavailable', cancelProxy: undefined });
  }
  schedule();
}

function startNext() {
  if (active) return;
  const job = queue.shift();
  if (!job) return;
  if (!current(job)) { schedule(); return; }
  try {
    const worker = new Worker(new URL('../engine/proxy.worker.ts', import.meta.url), { type: 'module' });
    active = { job, worker };
    worker.onmessage = (event: MessageEvent<ProxyResult>) => finish(job, event.data);
    worker.onerror = () => finish(job, { error: 'Proxy worker failed.' });
    worker.onmessageerror = () => finish(job, { error: 'Proxy worker failed.' });
    mediaStore.patch(job.id, { proxyStatus: 'generating' });
    worker.postMessage(job.request);
  } catch {
    if (active?.job === job) finish(job, { error: 'Proxy worker unavailable.' });
    else {
      if (current(job)) mediaStore.patch(job.id, { proxyStatus: 'unavailable', cancelProxy: undefined });
      schedule();
    }
  }
}

export function queueProxy(item: MediaItem) {
  const rt = mediaStore.get(item.id);
  if (!rt || rt.proxyStatus || !isProxyCandidate(item)) return;
  const { w: width, h: height } = proxyDimensions(item.width!, item.height!);
  const job: Job = { id: item.id, file: rt.file, request: { file: rt.file, origin: item.origin ?? 0, duration: item.duration, width, height } };
  queue.push(job);
  mediaStore.patch(item.id, {
    proxyStatus: 'queued',
    cancelProxy: () => {
      const i = queue.indexOf(job);
      if (i >= 0) queue.splice(i, 1);
      if (active?.job === job) {
        active.worker.terminate();
        active = null;
      }
      schedule();
    },
  });
  schedule();
}
