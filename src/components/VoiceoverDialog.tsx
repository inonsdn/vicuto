import { useEffect, useRef, useState } from 'react';
import { beginVoiceover, microphoneError, voiceoverFile, type VoiceRecording } from '../lib/voiceover';
import { Dialog } from './Dialog';

type Phase = 'idle' | 'requesting' | 'recording' | 'processing' | 'ready' | 'saving';

export function VoiceoverDialog({ onClose, onSave }: { onClose: () => void; onSave: (file: File) => Promise<boolean> }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const abort = useRef<AbortController | null>(null);
  const recording = useRef<VoiceRecording | null>(null);
  const previewUrl = useRef('');
  const started = useRef(0);

  useEffect(() => () => {
    abort.current?.abort();
    recording.current?.cancel();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
  }, []);
  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => setElapsed((performance.now() - started.current) / 1000), 100);
    return () => clearInterval(timer);
  }, [phase]);

  const clearPreview = () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = '';
    setUrl('');
    setFile(null);
  };
  const close = () => {
    abort.current?.abort();
    recording.current?.cancel();
    onClose();
  };

  const start = async () => {
    abort.current?.abort();
    clearPreview();
    setError('');
    setElapsed(0);
    const controller = new AbortController();
    abort.current = controller;
    setPhase('requesting');
    try {
      const rec = await beginVoiceover(controller.signal);
      if (controller.signal.aborted) { rec.cancel(); return; }
      recording.current = rec;
      started.current = performance.now();
      setPhase('recording');
    } catch (e) {
      if (!controller.signal.aborted) { setError(microphoneError(e)); setPhase('idle'); }
    }
  };
  const stop = async () => {
    const rec = recording.current;
    const controller = abort.current;
    if (!rec || !controller) return;
    setPhase('processing');
    try {
      const blob = await rec.stop();
      recording.current = null;
      if (controller.signal.aborted) return;
      const wav = await voiceoverFile(blob);
      if (controller.signal.aborted) return;
      const nextUrl = URL.createObjectURL(wav);
      previewUrl.current = nextUrl;
      setUrl(nextUrl);
      setFile(wav);
      setPhase('ready');
    } catch (e) {
      if (!controller.signal.aborted) { setError(microphoneError(e)); setPhase('idle'); }
    }
  };
  const save = async () => {
    if (!file) return;
    setPhase('saving');
    try {
      if (await onSave(file)) onClose();
      else { setError('Unable to import the recording. Try saving again.'); setPhase('ready'); }
    } catch (e) {
      setError(microphoneError(e));
      setPhase('ready');
    }
  };
  const timer = `${Math.floor(elapsed / 60).toString().padStart(2, '0')}:${Math.floor(elapsed % 60).toString().padStart(2, '0')}`;
  return (
    <Dialog id="voiceover-title" title="Record voiceover" onClose={close} busy={phase !== 'idle' && phase !== 'ready'}>
      <p className="note">Record from your microphone, then review and add the take to your source bin as a WAV file.</p>
      <div role="status" className="result">
        {phase === 'recording' ? <><span className="voice-dot" aria-hidden />Recording <span className="tc" data-testid="voiceover-timer">{timer}</span></>
          : phase === 'requesting' ? 'Waiting for microphone permission…'
          : phase === 'processing' ? 'Preparing recording…'
          : phase === 'saving' ? 'Adding recording…'
          : phase === 'ready' ? 'Recording ready' : 'Microphone off'}
      </div>
      {url && <audio controls src={url} aria-label="Review recording" style={{ width: '100%' }} />}
      {error && <p className="err" role="alert">{error}</p>}
      <div className="actions">
        <button className="btn lg" onClick={close}>Cancel</button>
        {phase === 'idle' && <button className="btn primary lg" onClick={start}>Start recording</button>}
        {phase === 'recording' && <button className="btn primary lg" onClick={stop}>Stop recording</button>}
        {phase === 'ready' && <>
          <button className="btn lg" onClick={start}>Record again</button>
          <button className="btn primary lg" onClick={save}>Add recording to bin</button>
        </>}
      </div>
    </Dialog>
  );
}
