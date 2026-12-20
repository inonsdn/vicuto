import { useState } from 'react';
import type { ProjectAspect, ProjectSettings } from '../types';
import { PROJECT_FPS, PROJECT_PRESETS, settingsOf, validCustomDimension, MIN_PROJECT_DIMENSION, MAX_PROJECT_DIMENSION } from '../lib/projectSettings';
import { Dialog } from './Dialog';

const ASPECTS: [ProjectAspect, string][] = [
  ['16:9', '16:9 — Landscape'],
  ['9:16', '9:16 — Portrait'],
  ['1:1', '1:1 — Square'],
  ['4:5', '4:5 — Portrait'],
  ['21:9', '21:9 — Ultrawide'],
  ['custom', 'Custom'],
];

interface Props {
  settings: ProjectSettings;
  onApply: (settings: ProjectSettings) => void;
  onClose: () => void;
}

export function ProjectSettingsDialog({ settings, onApply, onClose }: Props) {
  const [aspect, setAspect] = useState(settings.aspect);
  const [width, setWidth] = useState(String(settings.width));
  const [height, setHeight] = useState(String(settings.height));
  const [color, setColor] = useState(settings.background);
  const [fps, setFps] = useState(settings.fps);
  const custom = aspect === 'custom';
  const valid = !custom || (validCustomDimension(Number(width)) && validCustomDimension(Number(height)));
  const next = settingsOf({ aspect, width: Number(width), height: Number(height), background: color, fps });

  function changeAspect(value: ProjectAspect) {
    setAspect(value);
    if (value !== 'custom') {
      setWidth(String(PROJECT_PRESETS[value].width));
      setHeight(String(PROJECT_PRESETS[value].height));
    }
  }

  return (
    <Dialog title="Project settings" id="project-settings-title" onClose={onClose}>
      <form className="project-settings-form" onSubmit={(event) => {
        event.preventDefault();
        if (valid) onApply(next);
      }}>
        <div className="field">
          <label htmlFor="project-aspect">Aspect ratio</label>
          <select id="project-aspect" className="text project-setting-input" value={aspect} onChange={(event) => changeAspect(event.target.value as ProjectAspect)}>
            {ASPECTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        {custom ? (
          <div className="project-dimensions">
            <div className="field">
              <label htmlFor="project-width">Width (px)</label>
              <input id="project-width" type="number" className="text project-setting-input" min={MIN_PROJECT_DIMENSION} max={MAX_PROJECT_DIMENSION} step={2} value={width} onChange={(e) => setWidth(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="project-height">Height (px)</label>
              <input id="project-height" type="number" className="text project-setting-input" min={MIN_PROJECT_DIMENSION} max={MAX_PROJECT_DIMENSION} step={2} value={height} onChange={(e) => setHeight(e.target.value)} required />
            </div>
          </div>
        ) : (
          <div className="summary">
            <span>Project resolution</span>
            <span className="tc" data-testid="project-dimensions">{next.width}×{next.height}</span>
          </div>
        )}
        {!valid && <p className="err" role="alert">Enter even pixel dimensions from {MIN_PROJECT_DIMENSION} to {MAX_PROJECT_DIMENSION}.</p>}
        <div className="field">
          <label htmlFor="project-background">Background color</label>
          <div className="project-color">
            <input id="project-background" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            <span className="tc sub">{color.toUpperCase()}</span>
          </div>
        </div>
        <div className="field">
          <label htmlFor="project-fps">Project frame rate</label>
          <select id="project-fps" className="text project-setting-input" value={fps} onChange={(e) => setFps(Number(e.target.value))}>
            {PROJECT_FPS.map((rate) => <option key={rate} value={rate}>{rate} fps</option>)}
          </select>
          <span className="note">Default frame rate for preview and export.</span>
        </div>
        <div className="actions">
          <button type="button" className="btn lg" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary lg" disabled={!valid}>Apply settings</button>
        </div>
      </form>
    </Dialog>
  );
}
