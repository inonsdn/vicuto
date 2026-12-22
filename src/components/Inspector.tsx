import type { Clip, MediaItem, TextStyle, Track, Transform } from '../types';
import { TransformPanel } from './TransformPanel';
import { TextPanel } from './TextPanel';
import { clipEnd, clipLen, clipSpeed, isFrozen, isReversed, hasRamp, MIN_SPEED, MAX_SPEED } from '../lib/timeline';
import { fmtDb, fmtPrecise } from '../lib/time';
import { IMuted, ISpeaker } from './Icons';

interface Props {
  clip: Clip | null;
  track: Track | undefined;
  media: MediaItem | null;
  onTrimIn: (delta: number) => void;
  onTrimOut: (delta: number) => void;
  onVolume: (db: number, commit: boolean) => void;
  onMute: () => void;
  onSpeed: (rate: number) => void;
  onRamp: (start: number, end: number) => void;
  onReverse: () => void;
  onFreeze: () => void;
  freezeAllowed: boolean;
  onTransform: (patch: Partial<Transform> | null, done: boolean) => void;
  onText: (patch: Partial<TextStyle>, done: boolean) => void;
}

export function Inspector({ clip, track, media, onTrimIn, onTrimOut, onVolume, onMute, onTransform, onText, onSpeed, onRamp, onReverse, onFreeze, freezeAllowed }: Props) {
  const frozen = !!clip && isFrozen(clip);
  const reversed = !!clip && isReversed(clip);
  const ramped = !!clip && hasRamp(clip);
  const temporalEdges = clip?.still || frozen || reversed || ramped;
  return (
    <section aria-label="Clip inspector" className="insp">
      <div className="insp-body">
        <h2 className="panel-h">Clip</h2>
        {clip && track?.locked ? (
          <p className="sub">{track.name} is locked. Unlock the track to edit this clip.</p>
        ) : clip?.text ? (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>Text</span>
              <span className="sub" style={{ fontSize: 12 }}>
                {track?.name} · starts at <span className="tc">{fmtPrecise(clip.start)}</span> · lasts{' '}
                <span className="tc" data-testid="clip-dur">
                  {fmtPrecise(clipLen(clip))}
                </span>
              </span>
              <span className="sub">Drag the clip's edges on the timeline to make it longer or shorter.</span>
            </div>
            <div className="sep" />
            <TextPanel key={clip.id} text={clip.text} onChange={onText} />
          </>
        ) : clip && media ? (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  wordBreak: 'break-all',
                }}
              >
                {media.name}
              </span>
              <span className="sub" style={{ fontSize: 12 }}>
                {track?.name} · starts at <span className="tc">{fmtPrecise(clip.start)}</span>
              </span>
            </div>
            <div className="insp-grid">
              <span style={{ color: 'var(--text2)' }}>{temporalEdges ? 'Start' : 'Source in'}</span>
              <div className="stepper">
                <button onClick={() => onTrimIn(-1)} aria-label="Extend start by 1 second" disabled={ramped || (clip.still || frozen ? clip.start <= 0 : reversed ? clip.out >= media.duration - 1e-6 : clip.in <= 0)}>
                  −
                </button>
                <span className="tc" style={{ minWidth: 58, textAlign: 'center' }} data-testid="src-in">
                  {fmtPrecise(temporalEdges ? clip.start : clip.in)}
                </span>
                <button onClick={() => onTrimIn(1)} aria-label="Trim start by 1 second">
                  +
                </button>
              </div>
              <span style={{ color: 'var(--text2)' }}>{temporalEdges ? 'End' : 'Source out'}</span>
              <div className="stepper">
                <button onClick={() => onTrimOut(-1)} aria-label="Trim end by 1 second">
                  −
                </button>
                <span className="tc" style={{ minWidth: 58, textAlign: 'center' }} data-testid="src-out">
                  {fmtPrecise(temporalEdges ? clipEnd(clip) : clip.out)}
                </span>
                <button onClick={() => onTrimOut(1)} aria-label="Extend end by 1 second" disabled={ramped || (!clip.still && !frozen && (reversed ? clip.in <= 0 : clip.out >= media.duration - 1e-6))}>
                  +
                </button>
              </div>
              <span style={{ color: 'var(--text2)' }}>Duration</span>
              <span className="tc" style={{ textAlign: 'right' }} data-testid="clip-dur">
                {fmtPrecise(clipLen(clip))}
              </span>
              {!clip.still && !frozen && <>
              <label htmlFor="clip-speed" style={{ color: 'var(--text2)' }}>Playback speed</label>
              <div className="stepper">
                <input id="clip-speed" key={`${clip.id}:${clipSpeed(clip)}`} type="number" 
                  defaultValue={clipSpeed(clip)} min={MIN_SPEED} max={MAX_SPEED} step={0.01}
                  style={{ width: 76, textAlign: 'right' }}
                  onBlur={(e) => {
                    const value = e.currentTarget.valueAsNumber;
                    const next = Number.isFinite(value) ? Math.round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, value)) * 100) / 100 : clipSpeed(clip);
                    e.currentTarget.value = String(next);
                    if (Math.abs(next - clipSpeed(clip)) > 1e-9) onSpeed(next);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') { e.currentTarget.value = String(clipSpeed(clip)); e.currentTarget.blur(); }
                  }}
                  title="0.25×–4×; slowing pushes overlapping clips to the right"
                />
                <span aria-hidden>×</span>
              </div>
              </>}
            </div>
            {frozen && <span className="sub">Held frame at {fmtPrecise(clip.freezeFrame!)} in the source.</span>}
            {!clip.still && !frozen && <>
            <div className="usedbar" aria-hidden>
              <div
                style={{
                  left: `${(clip.in / media.duration) * 100}%`,
                  width: `${((clip.out - clip.in) / media.duration) * 100}%`,
                  background: track?.kind === 'video' ? '#5B85E0' : 'var(--audio)',
                }}
              />
            </div>
            <span className="sub" style={{ marginTop: -8 }}>
              Used part of the source file
            </span>
            <div className="sep" />
            <button className="btn" aria-pressed={reversed} onClick={onReverse}>Reverse clip</button>
            {track?.kind === 'video' && <button className="btn" disabled={!freezeAllowed} title="Insert a 2-second held frame at the playhead" onClick={onFreeze}>Freeze frame (2 s)</button>}
            <form key={`${clip.id}:${clip.speedRamp?.start}:${clip.speedRamp?.end}:${clipSpeed(clip)}`} onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              onRamp(Number(data.get('ramp-start')), Number(data.get('ramp-end')));
            }} className="insp-grid">
              <label htmlFor="ramp-start">Ramp start rate</label>
              <input id="ramp-start" name="ramp-start" type="number" required min={MIN_SPEED} max={MAX_SPEED} step={0.01} defaultValue={clip.speedRamp?.start ?? clipSpeed(clip)} />
              <label htmlFor="ramp-end">Ramp end rate</label>
              <input id="ramp-end" name="ramp-end" type="number" required min={MIN_SPEED} max={MAX_SPEED} step={0.01} defaultValue={clip.speedRamp?.end ?? clipSpeed(clip)} />
              <button className="btn" type="submit" style={{ gridColumn: '1 / -1' }}>Apply speed ramp</button>
              {ramped && <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 4 }}>
                <div role="img" aria-label={`Linear speed curve from ${clip.speedRamp!.start}× to ${clip.speedRamp!.end}×`} style={{ height: 44, position: 'relative', border: '1px solid var(--line)', overflow: 'hidden' }}>
                  <span style={{ display: 'block', position: 'absolute', inset: '0', background: 'var(--accent)', opacity: 0.7, clipPath: `polygon(0 ${100 * (1 - clip.speedRamp!.start / MAX_SPEED)}%, 100% ${100 * (1 - clip.speedRamp!.end / MAX_SPEED)}%, 100% 100%, 0 100%)` }} />
                </div>
                <button type="button" className="btn" onClick={() => onSpeed(clipSpeed(clip))}>Use constant speed</button>
              </div>}
            </form>
            </>}
            <div className="sep" />
            {media.hasAudio && !frozen ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <label htmlFor="clip-vol" style={{ color: 'var(--text2)' }}>
                    {media.kind === 'video' ? 'Video sound volume' : 'Volume'}
                  </label>
                  <span
                    className="tc"
                    style={{
                      color: clip.muted ? 'var(--accent-soft)' : 'var(--text)',
                    }}
                  >
                    {fmtDb(clip.volumeDb, clip.muted)}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button className={'btn icon s34' + (clip.muted ? ' on' : '')} aria-pressed={clip.muted} aria-label="Mute clip audio" onClick={onMute}>
                    {clip.muted ? <IMuted /> : <ISpeaker />}
                  </button>
                  <input
                    id="clip-vol"
                    type="range"
                    min={-30}
                    max={12}
                    step={1}
                    value={clip.volumeDb}
                    onChange={(e) => onVolume(Number(e.target.value), false)}
                    onPointerUp={(e) => onVolume(Number((e.target as HTMLInputElement).value), true)}
                    onKeyUp={(e) => onVolume(Number((e.target as HTMLInputElement).value), true)}
                    style={{ flex: '1 1 auto', minWidth: 0 }}
                  />
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    color: 'var(--muted)',
                  }}
                >
                  <span>−30 dB</span>
                  <span>0 dB</span>
                  <span>+12 dB</span>
                </div>
              </div>
            ) : (
              <span className="sub" style={{ fontSize: 12.5 }}>
                {frozen ? 'A held frame is silent.' : clip.still ? 'This still image has no sound.' : 'This video has no sound.'}
              </span>
            )}
            {track?.kind === 'video' && (
              <>
                <div className="sep" />
                <TransformPanel tf={clip.tf} onChange={onTransform} />
              </>
            )}
          </>
        ) : (
          <p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.5 }}>Select a clip on the timeline to trim, extend, split or remove it.</p>
        )}
      </div>
    </section>
  );
}
