import { useState } from 'react';
import type { Transform } from '../types';
import { isDefaultTf, tfOf } from '../engine/compose';

interface Props {
  tf: Partial<Transform> | undefined;
  /** patch = null resets everything */
  onChange: (patch: Partial<Transform> | null, done: boolean) => void;
}

interface FieldDef {
  key: keyof Transform;
  label: string;
  unit: string;
  /** shown value = stored × mul */
  mul: number;
  min: number;
  max: number;
  step: number;
  slider?: boolean;
}

const POS: FieldDef[] = [
  { key: 'x', label: 'Position X', unit: '%', mul: 100, min: -200, max: 200, step: 1 },
  { key: 'y', label: 'Position Y', unit: '%', mul: 100, min: -200, max: 200, step: 1 },
];
const SIZE: FieldDef[] = [
  { key: 'scale', label: 'Scale', unit: '%', mul: 100, min: 1, max: 500, step: 1, slider: true },
  { key: 'rotation', label: 'Rotation', unit: '°', mul: 1, min: -360, max: 360, step: 1 },
];
const CROP: FieldDef[] = [
  { key: 'cropL', label: 'Crop left', unit: '%', mul: 100, min: 0, max: 99, step: 1 },
  { key: 'cropR', label: 'Crop right', unit: '%', mul: 100, min: 0, max: 99, step: 1 },
  { key: 'cropT', label: 'Crop top', unit: '%', mul: 100, min: 0, max: 99, step: 1 },
  { key: 'cropB', label: 'Crop bottom', unit: '%', mul: 100, min: 0, max: 99, step: 1 },
];
const ALPHA: FieldDef = { key: 'opacity', label: 'Opacity', unit: '%', mul: 100, min: 0, max: 100, step: 1, slider: true };

const round = (v: number) => Math.round(v * 100) / 100;

/** Final Cut-style Transform / Crop / Opacity controls for a video clip. */
export function TransformPanel({ tf, onChange }: Props) {
  const t = tfOf(tf);
  const field = (f: FieldDef) => <Field key={f.key} f={f} value={t[f.key]} onChange={(v, done) => onChange({ [f.key]: v }, done)} />;
  return (
    <div className="tfp" role="group" aria-label="Transform">
      <div className="tfp-h">
        <span>Transform</span>
        <button className="btn sm" onClick={() => onChange(null, true)} disabled={isDefaultTf(tf)} title="Back to fit, centred, no crop, full opacity">
          Reset
        </button>
      </div>
      <div className="tfp-grid">
        {POS.map(field)}
        {SIZE.map(field)}
      </div>
      <span className="tfp-sub">Crop</span>
      <div className="tfp-grid">{CROP.map(field)}</div>
      <span className="tfp-sub">Compositing</span>
      <div className="tfp-grid">{field(ALPHA)}</div>
      <span className="sub" style={{ fontSize: 11.5 }}>
        Tip: drag the picture in the preview to move it.
      </span>
    </div>
  );
}

function Field({ f, value, onChange }: { f: FieldDef; value: number; onChange: (v: number, done: boolean) => void }) {
  const shown = round(value * f.mul);
  const [draft, setDraft] = useState<string | null>(null);
  const id = `tf-${f.key}`;
  const clamp = (n: number) => Math.min(f.max, Math.max(f.min, n));
  const commitText = (txt: string, done: boolean) => {
    const n = Number(txt);
    if (txt.trim() === '' || !Number.isFinite(n)) return;
    onChange(clamp(n) / f.mul, done);
  };
  return (
    <div className={'tfp-f' + (f.slider ? ' wide' : '')}>
      <label htmlFor={id}>{f.label}</label>
      <div className="tfp-in">
        {f.slider && (
          <input
            type="range"
            min={f.min}
            max={f.max}
            step={f.step}
            value={clamp(shown)}
            aria-label={`${f.label} slider`}
            onChange={(e) => onChange(Number(e.target.value) / f.mul, false)}
            onPointerUp={(e) => onChange(Number((e.target as HTMLInputElement).value) / f.mul, true)}
            onKeyUp={(e) => onChange(Number((e.target as HTMLInputElement).value) / f.mul, true)}
          />
        )}
        <input
          id={id}
          className="num tc"
          type="number"
          min={f.min}
          max={f.max}
          step={f.step}
          value={draft ?? String(shown)}
          onChange={(e) => {
            setDraft(e.target.value);
            commitText(e.target.value, false);
          }}
          onBlur={(e) => {
            commitText(e.target.value, true);
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitText((e.target as HTMLInputElement).value, true);
              setDraft(null);
            }
          }}
        />
        <span className="unit">{f.unit}</span>
      </div>
    </div>
  );
}
