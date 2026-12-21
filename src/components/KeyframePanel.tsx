import type { Clip, KeyframeEase } from '../types';
import { canKeyframeAt, keyAt, visibleKeyTimes } from '../lib/keyframes';

const EASES: [KeyframeEase, string][] = [
  ['linear', 'Linear'], ['ease-in', 'Ease in'], ['ease-out', 'Ease out'], ['ease-in-out', 'Ease in/out'],
];

export function KeyframePanel({ clip, playhead, onToggle, onEase, onSeek }: {
  clip: Clip;
  playhead: number;
  onToggle: () => void;
  onEase: (ease: KeyframeEase) => void;
  onSeek: (t: number) => void;
}) {
  const current = canKeyframeAt(clip, playhead) ? keyAt(clip, playhead) : undefined;
  const times = visibleKeyTimes(clip);
  const previous = times.filter((t) => t < playhead - 0.001).at(-1);
  const next = times.find((t) => t > playhead + 0.001);
  return (
    <section className="keyframe-panel" aria-label="Keyframes">
      <div className="keyframe-controls">
        <span className="tfp-sub">Keyframes</span>
        <button className="btn sm" aria-label="Previous keyframe" disabled={previous === undefined} onClick={() => previous !== undefined && onSeek(previous)}>‹</button>
        <button className={'btn sm' + (current ? ' on' : '')}
          aria-label={current ? 'Remove keyframe' : 'Add keyframe'}
          aria-pressed={!!current}
          title={current ? 'Remove key at playhead' : 'Add key at playhead'}
          disabled={!canKeyframeAt(clip, playhead)} onClick={onToggle}>{current ? '◆' : '◇'} {current ? 'Remove' : 'Add'}</button>
        <button className="btn sm" aria-label="Next keyframe" disabled={next === undefined} onClick={() => next !== undefined && onSeek(next)}>›</button>
      </div>
      <label className="keyframe-ease">
        Interpolation
        <select className="sel" aria-label="Keyframe interpolation" value={current?.ease ?? 'linear'}
          disabled={!current} onChange={(e) => onEase(e.target.value as KeyframeEase)}>
          {EASES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {times.length > 0 && <span className="sub">{times.length} {times.length === 1 ? 'keyframe' : 'keyframes'} · edits set a key at the playhead</span>}
    </section>
  );
}
