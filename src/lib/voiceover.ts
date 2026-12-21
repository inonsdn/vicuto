import { decodeAudio, toWav } from './audio';

export interface VoiceRecording {
  stop(): Promise<Blob>;
  cancel(): void;
}

export function microphoneError(error: unknown): string {
  const name = (error as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'Microphone permission was denied. Allow microphone access in your browser and try again.';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'No microphone was found.';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'The microphone is busy or could not be opened.';
  return error instanceof Error ? error.message : 'Could not record the microphone.';
}

const abortError = () => new DOMException('Recording cancelled', 'AbortError');

export async function beginVoiceover(signal: AbortSignal): Promise<VoiceRecording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Microphone recording needs a supported browser and a secure connection.');
  }
  if (signal.aborted) throw abortError();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  if (signal.aborted) { release(); throw abortError(); }
  const supported = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
    .find((mime) => MediaRecorder.isTypeSupported(mime));
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, supported ? { mimeType: supported } : undefined);
  } catch (e) {
    release();
    throw e;
  }
  const chunks: Blob[] = [];
  let cancelled = false;
  let fail: (reason: unknown) => void = () => {};
  const finished = new Promise<Blob>((resolve, reject) => {
    fail = reject;
    recorder.ondataavailable = ({ data }) => { if (data.size && !cancelled) chunks.push(data); };
    recorder.onstop = () => {
      release();
      signal.removeEventListener('abort', cancel);
      if (cancelled) return;
      const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || 'audio/webm' });
      if (blob.size) resolve(blob);
      else reject(new Error('No recording was captured. Try recording a little longer.'));
    };
    recorder.onerror = () => {
      release();
      signal.removeEventListener('abort', cancel);
      reject(new Error('Microphone recording was interrupted.'));
    };
  });
  finished.catch(() => {});
  function cancel() {
    if (cancelled) return;
    cancelled = true;
    chunks.length = 0;
    try { if (recorder.state !== 'inactive') recorder.stop(); } finally {
      release();
      signal.removeEventListener('abort', cancel);
      fail(abortError());
    }
  }
  try { recorder.start(250); }
  catch (e) { cancel(); throw e; }
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  return {
    stop() {
      if (recorder.state !== 'inactive') recorder.stop();
      return finished;
    },
    cancel,
  };
}

/** WAV is supported by the editor even on browsers recording AAC instead of WebM/Opus. */
export async function voiceoverFile(blob: Blob, now = new Date()): Promise<File> {
  const decoded = await decodeAudio(blob, false);
  if (!decoded || decoded.duration < 0.05) throw new Error('No audio was recorded. Try recording a little longer.');
  const wav = await toWav(decoded);
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return new File([wav], `Voiceover-${stamp}.wav`, { type: 'audio/wav', lastModified: now.getTime() });
}
