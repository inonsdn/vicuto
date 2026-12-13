/** 75.4 -> "1:15" */
export function fmtShort(sec: number): string {
  const s = Math.max(0, Math.floor(sec + 1e-6));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const ss = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** 75.4 -> "00:01:15.13" (hundredths) */
export function fmtTC(sec: number): string {
  const t = Math.max(0, sec);
  const total = Math.floor(t * 100 + 1e-6);
  const cs = total % 100;
  const s = Math.floor(total / 100);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(r)}.${p(cs)}`;
}

/** 75.4 -> "1:15.4" */
export function fmtPrecise(sec: number): string {
  const t = Math.max(0, sec);
  const tenths = Math.round(t * 10);
  const m = Math.floor(tenths / 600);
  const r = (tenths % 600) / 10;
  return `${m}:${r.toFixed(1).padStart(4, '0')}`;
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);

export function fmtDb(db: number, muted: boolean): string {
  if (muted) return 'Muted';
  if (db === 0) return '0 dB';
  return `${db > 0 ? '+' : '−'}${Math.abs(db)} dB`;
}
