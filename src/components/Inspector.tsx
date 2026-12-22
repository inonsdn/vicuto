import type { Clip, MediaItem, TextStyle, Track, Transform } from '../types';
import type { ClipLook } from '../lib/visualEffects';
import { VisualEffectsPanel } from './VisualEffectsPanel';
import { TransformPanel } from './TransformPanel';
import { TextPanel } from './TextPanel';
import { clipEnd, clipLen, clipSpeed, MIN_SPEED, MAX_SPEED } from '../lib/timeline';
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
  onTransform: (patch: Partial<Transform> | null, done: boolean) => void;
  onLook: (look: ClipLook|undefined)=>void;
  onText: (patch: Partial<TextStyle>, done: boolean) => void;
}

export function Inspector({ clip, track, media, onTrimIn, onTrimOut, onVolume, onMute, onTransform, onText, onLook, onSpeed }: Props) {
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
              <span style={{ color: 'var(--text2)' }}>{clip.still ? 'Start' : 'Source in'}</span>
              <div className="stepper">
                <button onClick={() => onTrimIn(-1)} aria-label="Extend start by 1 second" disabled={clip.still ? clip.start <= 0 : clip.in <= 0}>
                  −
                </button>
                <span className="tc" style={{ minWidth: 58, textAlign: 'center' }} data-testid="src-in">
                  {fmtPrecise(clip.still ? clip.start : clip.in)}
                </span>
                <button onClick={() => onTrimIn(1)} aria-label="Trim start by 1 second">
                  +
                </button>
              </div>
              <span style={{ color: 'var(--text2)' }}>{clip.still ? 'End' : 'Source out'}</span>
              <div className="stepper">
                <button onClick={() => onTrimOut(-1)} aria-label="Trim end by 1 second">
                  −
                </button>
                <span className="tc" style={{ minWidth: 58, textAlign: 'center' }} data-testid="src-out">
                  {fmtPrecise(clip.still ? clipEnd(clip) : clip.out)}
                </span>
                <button onClick={() => onTrimOut(1)} aria-label="Extend end by 1 second" disabled={!clip.still && clip.out >= media.duration - 1e-6}>
                  +
                </button>
              </div>
              <span style={{ color: 'var(--text2)' }}>Duration</span>
              <span className="tc" style={{ textAlign: 'right' }} data-testid="clip-dur">
                {fmtPrecise(clipLen(clip))}
              </span>
              {!clip.still && <>
              <label htmlFor="clip-speed" style={{ color: 'var(--text2)' }}>Playback speed</label>
              <div className="stepper">
                <input id="clip-speed" key={`${clip.id}:${clipSpeed(clip)}`} type="number" 
                  defaultValue={clipSpeed(clip)} min={MIN_SPEED} max={MAX_SPEED} step={0.01}
                  style={{ width: 76, textAlign: 'right' }}
                  onBlur={(e) => {
                    const value = e.currentTarget.valueAsNumber;
                    const next = Number.isFinite(value) ? Math.round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, value)) * 100) / 100 : clipSpeed(clip);
                    e.currentTarget.value = String(next);
                    onSpeed(next);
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
            {!clip.still && <>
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
            </>}
            <div className="sep" />
            {media.hasAudio && !clip.audioDetached ? (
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
                    {track?.kind === 'video' ? 'Video sound volume' : 'Volume'}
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
                {clip.still ? 'This still image has no sound.' : clip.audioDetached ? 'Sound has been separated to an audio clip.' : 'This video has no sound.'}
              </span>
            )}
            {track?.kind === 'video' && (
              <>
                <div className="sep" />
                <TransformPanel tf={clip.tf} onChange={onTransform} />
                <VisualEffectsPanel key={clip.id} look={clip.look} onChange={onLook}/>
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
