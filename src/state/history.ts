import type { Doc } from '../types';
import { normalizeTransitions } from '../lib/transitions';
import { clampToSource } from '../lib/timeline';

export interface History {
  doc: Doc;
  past: Doc[];
  future: Doc[];
}

const LIMIT = 100;

export type HistoryAction =
  | { type: 'commit'; doc: Doc; base?: Doc } // base = state before a drag started
  | { type: 'live'; doc: Doc } // during a drag: no undo entry
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'replace-source'; from: string; to: string; duration: number }
  | { type: 'discard-source'; id: string }
  | { type: 'reset'; doc: Doc };

export function historyReducer(h: History, a: HistoryAction): History {
  switch (a.type) {
    case 'commit': {
      const before = a.base ?? h.doc;
      if (before === a.doc) return a.base ? { ...h, doc: normalizeTransitions(a.doc) } : h;
      return { doc: normalizeTransitions(a.doc), past: [...h.past, before].slice(-LIMIT), future: [] };
    }
    case 'live':
      return { ...h, doc: a.doc };
    case 'undo': {
      if (!h.past.length) return h;
      const prev = h.past[h.past.length - 1];
      return { doc: prev, past: h.past.slice(0, -1), future: [h.doc, ...h.future] };
    }
    case 'redo': {
      if (!h.future.length) return h;
      const [next, ...rest] = h.future;
      return { doc: next, past: [...h.past, h.doc], future: rest };
    }
    case 'replace-source': {
      const remap = (d: Doc): Doc => {
        const next = clampToSource(d, a.from, a.duration);
        return normalizeTransitions({ ...next, clips: next.clips.map(c => c.mediaId === a.from ? { ...c, mediaId: a.to } : c) });
      };
      return { doc: remap(h.doc), past: h.past.map(remap), future: h.future.map(remap) };
    }
    case 'discard-source': {
      const discard = (d: Doc): Doc => normalizeTransitions({ ...d, clips: d.clips.filter(c => c.mediaId !== a.id) });
      return { doc: discard(h.doc), past: h.past.map(discard), future: h.future.map(discard) };
    }
    case 'reset':
      return { doc: a.doc, past: [], future: [] };
  }
}
