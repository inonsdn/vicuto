import { describe, expect, it } from 'vitest';
import { addBeatMarkers, detectBeats, validMarkers } from '../../src/lib/beats';
import { historyReducer } from '../../src/state/history';
import { initialTracks, type Clip, type Doc } from '../../src/types';

function sampleAudio(pulses: number[], duration = 4, rate = 8000) {
  const data = new Float32Array(duration * rate);
  for (const t of pulses) {
    for (let i = Math.round(t * rate); i < Math.min(data.length, (t + 0.05) * rate); i++) data[i] = 0.8 * Math.sin(2 * Math.PI * 100 * i / rate);
  }
  return { sampleRate: rate, length: data.length, numberOfChannels: 1, getChannelData: () => data };
}
const clip: Clip = { id: 'c', mediaId: 'm', track: 'A1', start: 7, in: 1, out: 3, volumeDb: 0, muted: false };
const doc: Doc = { tracks: initialTracks(), clips: [clip], length: 60, range: null };

describe('beat analysis', () => {
  it('finds isolated rhythmic onsets without double-triggering or silent detections', () => {
    expect(detectBeats(sampleAudio([]))).toEqual([]);
    const beats = detectBeats(sampleAudio([0.5, 1.0, 1.5, 2.5, 3.5]));
    expect(beats).toEqual([0.5, 1, 1.5, 2.5, 3.5]);
    const trimmed = detectBeats(sampleAudio([0.5, 1.0, 1.5, 2.5, 3.5]), 1, 3);
    expect(trimmed).toEqual([1, 1.5, 2.5]);
  });

  it('converts source onsets to timeline timestamps, avoids duplicate and out-of-trim beats, and supports undo', () => {
    const first = addBeatMarkers(doc, clip, [0.5, 1, 1.5, 2.5, 3]);
    expect(first.added).toBe(3);
    expect(first.doc.markers?.map((m) => m.time)).toEqual([7, 7.5, 8.5]);
    expect(new Set(first.doc.markers?.map((m) => m.id)).size).toBe(3);
    expect(addBeatMarkers(first.doc, clip, [1, 1.5, 2.5])).toEqual({ doc: first.doc, added: 0 });
    const h = historyReducer({ doc, past: [], future: [] }, { type: 'commit', doc: first.doc });
    expect(historyReducer(h, { type: 'undo' }).doc).toBe(doc);
    const faster = { ...clip, speed: 2 };
    expect(addBeatMarkers(doc, faster, [1, 1.5, 2.5]).doc.markers?.map((m) => m.time)).toEqual([7, 7.25, 7.75]);
  });

  it('filters malformed and duplicate persisted markers', () => {
    const a = { id: 'a', time: 2, name: 'Beat 1', color: '#E7B75A' };
    expect(validMarkers([null, a, { ...a, time: 3 }, { ...a, id: 'b', time: -1 }, { ...a, id: 'c', color: 'invalid' }, { ...a, id: 'd', time: 1 }])).toEqual([
      { ...a, id: 'd', time: 1 }, a,
    ]);
  });
});
