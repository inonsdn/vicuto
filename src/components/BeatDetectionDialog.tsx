import { useEffect, useState } from 'react';
import type { Clip, MediaItem } from '../types';
import { detectBeats } from '../lib/beats';
import { ensureAudio } from '../lib/media';
import { Dialog } from './Dialog';

export function BeatDetectionDialog({ clip, media, onClose, onApply }: { clip: Clip; media: MediaItem; onClose: () => void; onApply: (sourceTimes: number[]) => void }) {
  const [sensitivity, setSensitivity] = useState(50);
  const [audio, setAudio] = useState<AudioBuffer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [beats, setBeats] = useState<number[] | null>(null);

  useEffect(() => {
    let active = true;
    ensureAudio(media).then((buffer) => {
      if (!active) return;
      setAudio(buffer);
      setLoading(false);
      if (!buffer) setError('Audio is missing or could not be decoded.');
    }, () => {
      if (active) { setLoading(false); setError('Could not decode audio.'); }
    });
    return () => { active = false; };
  }, [media]);

  const analyze = () => {
    if (!audio) return;
    setError('');
    setBeats(detectBeats(audio, clip.in, clip.out, sensitivity / 100));
  };

  return (
    <Dialog id="beats-title" title="Detect beats" onClose={onClose}>
      <p className="note">Find likely rhythmic onsets in the selected clip. Markers are placed at their corresponding timeline positions.</p>
      <p className="sub">{media.name}</p>
      <div className="field">
        <label htmlFor="beat-sensitivity">Sensitivity <span className="tc">{sensitivity}%</span></label>
        <input id="beat-sensitivity" type="range" min={0} max={100} value={sensitivity} onChange={(e) => { setSensitivity(Number(e.target.value)); setBeats(null); }} />
      </div>
      <span role="status" className="sub" data-testid="beat-result">
        {loading ? 'Decoding audio…' : beats ? `${beats.length} beat candidate${beats.length === 1 ? '' : 's'} found` : 'Ready to analyze'}
      </span>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="actions">
        <button className="btn lg" onClick={onClose}>Cancel</button>
        <button className="btn lg" disabled={!audio || loading} onClick={analyze}>Analyze audio</button>
        <button className="btn primary lg" disabled={!beats?.length} onClick={() => beats && onApply(beats)}>Add beat markers</button>
      </div>
    </Dialog>
  );
}
