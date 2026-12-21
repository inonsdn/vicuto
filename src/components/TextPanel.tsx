import { useState } from 'react';
import type { OverlayAssetId, TextLayer, TextStyle } from '../types';
import { DEFAULT_TEXT } from '../types';
import { ANIMS, FONTS, MOTIONS, textOf } from '../engine/text';
import { OVERLAY_ASSETS, overlayAsset } from '../engine/overlayAssets';
import { addTextLayer, changeTextLayer, TEXT_TEMPLATES, textTemplate, textLayers } from '../lib/textStyles';

interface Props {
  text: Partial<TextStyle> | undefined;
  onChange: (patch: Partial<TextStyle>, done: boolean) => void;
}

const PRESETS: { label: string; style: Partial<TextStyle> }[] = [
  { label: 'Title', style: { font: 'Inter', size: 110, bold: true, italic: false, color: '#FFFFFF', shadow: true, outline: false, box: false, y: 0, animIn: 'fade', animOut: 'fade', motion: 'none' } },
  { label: 'Lower third', style: { font: 'Inter', size: 54, bold: true, italic: false, color: '#FFFFFF', box: true, boxColor: '#111111', boxOpacity: 0.75, shadow: false, outline: false, align: 'left', x: -0.25, y: 0.33, animIn: 'slide-right', animOut: 'fade', motion: 'none' } },
  { label: 'Subtitle', style: { font: 'Kanit', size: 56, bold: false, italic: false, color: '#FFFFFF', outline: true, outlineColor: '#000000', outlineWidth: 5, shadow: false, box: false, align: 'center', x: 0, y: 0.38, animIn: 'none', animOut: 'none', motion: 'none' } },
  { label: 'Big bold', style: { font: 'Bebas Neue', size: 220, bold: false, color: '#FF7A59', outline: false, shadow: true, box: false, x: 0, y: 0, animIn: 'pop', animOut: 'zoom', motion: 'pulse' } },
  { label: 'Credits', style: { font: 'Playfair Display', size: 60, bold: false, italic: true, color: '#FFFFFF', shadow: true, box: false, align: 'center', x: 0, y: 0, animIn: 'none', animOut: 'none', motion: 'scroll-up' } },
];

/** Final Cut-style text inspector: text, font, style, placement and movement. */
export function TextPanel({ text, onChange }: Props) {
  const whole = textOf(text);
  const blocks = textLayers(whole);
  const [block, setBlock] = useState(0);
  const active = Math.min(block, blocks.length - 1);
  const st = blocks[active];
  const asset = overlayAsset(st.asset);
  const edit = (patch: Partial<TextLayer>, done: boolean) => onChange(changeTextLayer(whole, active, patch), done);
  const set = (patch: Partial<TextLayer>) => edit(patch, true);
  const chooseAsset = (id: OverlayAssetId) => {
    const next = overlayAsset(id);
    set(next ? { asset: id, color: next.color, gradient: false, size: 180, box: false, outline: false,
      animIn: st.animIn === 'typewriter' ? 'fade' : st.animIn, animOut: st.animOut === 'typewriter' ? 'fade' : st.animOut,
      motion: st.motion === 'wave' ? 'none' : st.motion } : { asset: 'none' });
  };
  const addBlock = () => {
    onChange(addTextLayer(whole), true);
    setBlock(blocks.length);
  };
  const removeBlock = () => {
    if (active === 0) return;
    onChange({ layers: (whole.layers ?? []).filter((_, i) => i !== active - 1) }, true);
    setBlock(Math.max(0, active - 1));
  };
  return (
    <div className="tfp txp" role="group" aria-label="Text">
      <div className="tfp-h">
        <label htmlFor="tx-content">Text</label>
      </div>
      <div className="tfp-f">
        <label htmlFor="tx-block">Text / graphic block</label>
        <div className="row">
          <select id="tx-block" className="sel" value={active} onChange={(e) => setBlock(Number(e.target.value))}>
            {blocks.map((b, i) => <option key={i} value={i}>{i + 1}. {(overlayAsset(b.asset)?.label ?? b.content.split('\n')[0]) || 'Empty text'}</option>)}
          </select>
          <button className="btn sm" onClick={addBlock} aria-label="Add text block">+</button>
          <button className="btn sm" onClick={removeBlock} disabled={active === 0} aria-label="Remove text block">−</button>
        </div>
      </div>
      <textarea
        id="tx-content"
        className="txarea"
        rows={3}
        value={st.content}
        disabled={!!asset}
        onChange={(e) => edit({ content: e.target.value }, false)}
        onBlur={(e) => edit({ content: e.target.value }, true)}
        placeholder="Type your text (Enter for a new line)"
      />
      <div className="presets" role="group" aria-label="Text presets">
        {PRESETS.map((p) => (
          <button key={p.label} className="chip" onClick={() => set({ asset: 'none', gradient: false, curve: 0, ...p.style })}>
            {p.label}
          </button>
        ))}
      </div>

      <span className="tfp-sub">Templates</span>
      <div className="presets" role="group" aria-label="Text templates">
        {TEXT_TEMPLATES.map(t => <button key={t.id} className="chip" onClick={() => {
          onChange(textTemplate(t.id, whole.content), true);
          setBlock(0);
        }}>{t.label}</button>)}
      </div>
      <span className="tfp-sub">Text, shapes and stickers</span>
      <div className="tfp-f">
        <label htmlFor="tx-asset">Overlay type</label>
        <select id="tx-asset" className="sel" value={st.asset ?? 'none'} onChange={e => chooseAsset(e.target.value as OverlayAssetId)}>
          <option value="none">Text</option>
          {(['Shapes', 'Stickers'] as const).map(group => <optgroup key={group} label={group}>
            {OVERLAY_ASSETS.filter(a => a.group === group).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
          </optgroup>)}
        </select>
        {asset && <svg viewBox="0 0 100 100" width="48" height="48" role="img" aria-label={asset.label + ' preview'}>
          <path d={asset.path} fill={st.color} />
          {asset.details?.map(part => <path key={part.path} d={part.path} fill={part.color} />)}
        </svg>}
      </div>
      <span className="tfp-sub">{asset ? 'Appearance' : 'Font'}</span>
      <div className="tfp-grid">
        {!asset && <div className="tfp-f wide">
          <label htmlFor="tx-font">Font</label>
          <select id="tx-font" className="sel" value={st.font} onChange={(e) => set({ font: e.target.value })} style={{ fontFamily: `"${st.font}"` }}>
            {FONTS.map((f) => (
              <option key={f.name} value={f.name} style={{ fontFamily: `"${f.name}"` }}>
                {f.label}
              </option>
            ))}
          </select>
        </div>}
        <Num id="tx-size" label="Size" unit="px" value={st.size} min={8} max={600} onChange={(v, d) => edit({ size: v }, d)} />
        <div className="tfp-f">
          <label htmlFor="tx-color">Color</label>
          <input id="tx-color" type="color" className="color" value={st.color} onChange={(e) => set({ color: e.target.value.toUpperCase() })} />
        </div>
        <Check label="Gradient fill" on={!!st.gradient} onChange={v => set({ gradient: v })} />
        {st.gradient && <>
          <div className="tfp-f">
            <label htmlFor="tx-gradient">Gradient color</label>
            <input id="tx-gradient" type="color" className="color" value={st.gradientColor ?? '#FF7A59'} onChange={e => set({ gradientColor: e.target.value.toUpperCase() })} />
          </div>
          <Num id="tx-gradient-angle" label="Gradient angle" unit="°" value={st.gradientAngle ?? 0} min={0} max={360} onChange={(v, d) => edit({ gradientAngle: v }, d)} />
        </>}
        {!asset && <div className="tfp-f wide">
          <span className="lbl2">Style</span>
          <div className="seg">
            <Toggle label="Bold" on={st.bold} onClick={() => set({ bold: !st.bold })}>
              <b>B</b>
            </Toggle>
            <Toggle label="Italic" on={st.italic} onClick={() => set({ italic: !st.italic })}>
              <i>I</i>
            </Toggle>
            <Toggle label="Underline" on={st.underline} onClick={() => set({ underline: !st.underline })}>
              <u>U</u>
            </Toggle>
            <span className="vsep" aria-hidden />
            {(['left', 'center', 'right'] as const).map((a) => (
              <Toggle key={a} label={`Align ${a}`} on={st.align === a} onClick={() => set({ align: a })}>
                <AlignIcon a={a} />
              </Toggle>
            ))}
          </div>
        </div>}
        {!asset && <>
          <Num id="tx-spacing" label="Letter spacing" unit="px" value={st.spacing} min={-20} max={100} onChange={(v, d) => edit({ spacing: v }, d)} />
          <Num id="tx-curve" label="Curve" unit="%" value={st.curve ?? 0} min={-100} max={100} onChange={(v, d) => edit({ curve: v }, d)} />
        </>}
        <Num id="tx-opacity" label="Opacity" unit="%" value={Math.round(st.opacity * 100)} min={0} max={100} onChange={(v, d) => edit({ opacity: v / 100 }, d)} />
      </div>

      <span className="tfp-sub">Outline, shadow, background</span>
      <div className="tfp-grid">
        <Check label="Outline" on={st.outline} onChange={(v) => set({ outline: v })} />
        <div className="tfp-f row">
          <input type="color" className="color sm" aria-label="Outline color" value={st.outlineColor} onChange={(e) => set({ outlineColor: e.target.value.toUpperCase(), outline: true })} />
          <Num id="tx-ow" label="Width" unit="px" value={st.outlineWidth} min={1} max={40} onChange={(v, d) => edit({ outlineWidth: v, outline: true }, d)} compact />
        </div>
        <Check label="Shadow" on={st.shadow} onChange={(v) => set({ shadow: v })} />
        <span />
        <Check label="Background box" on={st.box} onChange={(v) => set({ box: v })} />
        <div className="tfp-f row">
          <input type="color" className="color sm" aria-label="Background color" value={st.boxColor} onChange={(e) => set({ boxColor: e.target.value.toUpperCase(), box: true })} />
          <Num id="tx-bo" label="Opacity" unit="%" value={Math.round(st.boxOpacity * 100)} min={0} max={100} onChange={(v, d) => edit({ boxOpacity: v / 100, box: true }, d)} compact ariaLabel="Background opacity" />
        </div>
      </div>

      <span className="tfp-sub">Placement</span>
      <div className="tfp-grid">
        <Num id="tx-x" label="Position X" unit="%" value={Math.round(st.x * 1000) / 10} min={-100} max={100} onChange={(v, d) => edit({ x: v / 100 }, d)} />
        <Num id="tx-y" label="Position Y" unit="%" value={Math.round(st.y * 1000) / 10} min={-100} max={100} onChange={(v, d) => edit({ y: v / 100 }, d)} />
        <div className="tfp-f wide">
          <span className="lbl2">Quick place</span>
          <div className="place" role="group" aria-label="Quick place">
            {[-1, 0, 1].map((r) =>
              [-1, 0, 1].map((col) => (
                <button
                  key={`${r}${col}`}
                  aria-label={`Place ${['top', 'middle', 'bottom'][r + 1]} ${['left', 'centre', 'right'][col + 1]}`}
                  className={Math.abs(st.x - col * 0.3) < 0.01 && Math.abs(st.y - r * 0.36) < 0.01 ? 'on' : ''}
                  onClick={() => set({ x: col * 0.3, y: r * 0.36 })}
                />
              )),
            )}
          </div>
        </div>
      </div>

      <span className="tfp-sub">Movement</span>
      <div className="tfp-grid">
        <Pick id="tx-in" label="Animate in" value={st.animIn} options={asset ? ANIMS.filter(a => a.id !== 'typewriter') : ANIMS} onChange={(v) => set({ animIn: v as TextStyle['animIn'] })} />
        <Pick id="tx-out" label="Animate out" value={st.animOut} options={asset ? ANIMS.filter(a => a.id !== 'typewriter') : ANIMS} onChange={(v) => set({ animOut: v as TextStyle['animOut'] })} />
        <Num id="tx-ad" label="In / out time" unit="s" value={st.animDur} min={0.1} max={5} step={0.1} onChange={(v, d) => edit({ animDur: v }, d)} />
        <span />
        <Pick id="tx-motion" label="Movement" value={st.motion} options={asset ? MOTIONS.filter(m => m.id !== 'wave') : MOTIONS} onChange={(v) => set({ motion: v as TextStyle['motion'] })} />
        <Num id="tx-speed" label="Speed" unit="×" value={st.speed} min={0.25} max={4} step={0.25} onChange={(v, d) => edit({ speed: v }, d)} />
      </div>
      <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => set({ ...DEFAULT_TEXT, content: st.content })}>
        Reset style
      </button>
      <span className="sub" style={{ fontSize: 11.5 }}>
        Drag the clip in the preview to move all blocks together.
      </span>
    </div>
  );
}

function Toggle({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={'btn icon s30' + (on ? ' on' : '')} aria-pressed={on} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function Check({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="chk">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Pick({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: { id: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="tfp-f">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="sel" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function Num(p: { id: string; label: string; unit: string; value: number; min: number; max: number; step?: number; compact?: boolean; ariaLabel?: string; onChange: (v: number, done: boolean) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(p.max, Math.max(p.min, n));
  const send = (txt: string, done: boolean) => {
    const n = Number(txt);
    if (txt.trim() === '' || !Number.isFinite(n)) return;
    p.onChange(clamp(n), done);
  };
  return (
    <div className={'tfp-f' + (p.compact ? ' compact' : '')}>
      {!p.compact && <label htmlFor={p.id}>{p.label}</label>}
      <div className="tfp-in">
        <input
          id={p.id}
          aria-label={p.compact ? (p.ariaLabel ?? p.label) : undefined}
          className="num tc"
          type="number"
          min={p.min}
          max={p.max}
          step={p.step ?? 1}
          value={draft ?? String(p.value)}
          onChange={(e) => {
            setDraft(e.target.value);
            send(e.target.value, false);
          }}
          onBlur={(e) => {
            send(e.target.value, true);
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              send((e.target as HTMLInputElement).value, true);
              setDraft(null);
            }
          }}
        />
        <span className="unit">{p.unit}</span>
      </div>
    </div>
  );
}

function AlignIcon({ a }: { a: 'left' | 'center' | 'right' }) {
  const xs = a === 'left' ? [4, 4, 4] : a === 'right' ? [20, 20, 20] : [12, 12, 12];
  const ws = [16, 10, 13];
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      {ws.map((w, i) => {
        const x0 = a === 'left' ? xs[i] : a === 'right' ? xs[i] - w : xs[i] - w / 2;
        return <path key={i} d={`M${x0} ${6 + i * 6}h${w}`} />;
      })}
    </svg>
  );
}
