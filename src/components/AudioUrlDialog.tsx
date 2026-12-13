import { useRef, useState } from 'react';
import type { MediaItem } from '../types';
import { checkUrl, importAudioFromUrl, UrlImportError, type UrlStep } from '../lib/urlAudio';
import { Dialog } from './Dialog';

interface Props {
  onClose: () => void;
  /** Adds the WAV file to the bin and returns the new item. */
  onImported: (file: File, url: string) => Promise<MediaItem>;
  onAddToTimeline: (m: MediaItem) => void;
}

const STEPS: [UrlStep, string][] = [
  ['download', 'Downloading'],
  ['decode', 'Reading the audio'],
  ['wav', 'Converting to WAV (44.1 kHz, 16-bit)'],
];

export function AudioUrlDialog({ onClose, onImported, onAddToTimeline }: Props) {
  const [url, setUrl] = useState('');
  const [phase, setPhase] = useState<'form' | 'busy' | 'done'>('form');
  const [step, setStep] = useState<UrlStep>('download');
  const [pct, setPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [item, setItem] = useState<MediaItem | null>(null);
  const abort = useRef<AbortController | null>(null);

  const close = () => {
    abort.current?.abort();
    onClose();
  };

  async function start() {
    if (!checkUrl(url)) {
      setError('Enter a full link that starts with https://');
      return;
    }
    setError(null);
    setPhase('busy');
    abort.current = new AbortController();
    try {
      const file = await importAudioFromUrl(
        url,
        (s, p) => {
          setStep(s);
          const base = s === 'download' ? 0 : s === 'decode' ? 70 : 85;
          const span = s === 'download' ? 70 : 15;
          setPct(Math.round(base + (p / 100) * span));
        },
        abort.current.signal,
      );
      if (abort.current.signal.aborted) return;
      const m = await onImported(file, url.trim());
      setPct(100);
      setItem(m);
      setPhase('done');
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError(e instanceof UrlImportError ? e.message : `Could not import this audio: ${(e as Error).message}`);
      setPhase('form');
    }
  }

  const idx = STEPS.findIndex(([s]) => s === step);
  return (
    <Dialog title="Import audio from URL" id="audio-title" onClose={close} busy={phase === 'busy'}>
      {phase === 'form' && (
        <>
          <div className="field">
            <label htmlFor="audio-url">Audio link</label>
            <input
              id="audio-url"
              className={'text' + (error ? ' bad' : '')}
              type="url"
              value={url}
              placeholder="https://example.com/music/track.mp3"
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && start()}
              aria-describedby={error ? 'audio-err' : undefined}
            />
            {error && (
              <span className="err" id="audio-err" role="alert">
                {error}
              </span>
            )}
          </div>
          <p className="note">
            Works with direct links to MP3, M4A, OGG, WAV or the sound of an MP4. The audio is converted to a WAV file (44.1 kHz, 16-bit stereo) in your browser and
            added to the source bin. If the site does not allow downloads, download the file and upload it instead.
          </p>
          <div className="actions">
            <button className="btn lg" onClick={close}>
              Cancel
            </button>
            <button className="btn primary lg" onClick={start}>
              Import and convert
            </button>
          </div>
        </>
      )}
      {phase === 'busy' && (
        <>
          <div className="steps">
            {STEPS.map(([s, label], i) => (
              <div className="step" key={s}>
                <span className={'dot' + (i < idx ? ' done' : i === idx ? ' active' : '')} aria-hidden />
                <span style={{ color: i > idx ? 'var(--muted)' : 'var(--text)' }}>{label}</span>
              </div>
            ))}
          </div>
          <div className="progress" role="progressbar" aria-label="Converting audio" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div style={{ width: `${pct}%` }} />
          </div>
          <span className="tc sub" style={{ fontSize: 12 }}>
            {pct}%
          </span>
        </>
      )}
      {phase === 'done' && item && (
        <>
          <div className="result">
            <span className="thumb" style={{ background: '#5C4A1E' }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{item.name}</span>
              <span className="sub" style={{ fontSize: 12 }}>
                Added to the source bin · WAV · 44.1 kHz
              </span>
            </span>
          </div>
          <div className="actions">
            <button className="btn lg" onClick={onClose}>
              Done
            </button>
            <button
              className="btn primary lg"
              onClick={() => {
                onAddToTimeline(item);
                onClose();
              }}
            >
              Add to timeline
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
