/** Per-clip non-destructive visual look; zero is neutral for every numeric adjustment. */
export type AdjustmentKey = 'brightness'|'contrast'|'saturation'|'temperature'|'tint'|'exposure'|'highlights'|'shadows'|'vignette'|'sharpen'|'blur';
export type EffectKey = 'mosaic'|'glitch'|'rgbSplit'|'grain'|'zoomShake'|'keyTolerance'|'keySpill'|'maskFeather';
export type Blend = 'source-over'|'multiply'|'screen'|'overlay'|'lighter';
export interface CubeLut {
  title: string;
  size: number;
  domainMin: [number,number,number];
  domainMax: [number,number,number];
  /** RGB bytes in .cube order (red index fastest), base64-encoded for project storage. */
  rgb: string;
}
export interface ClipLook extends Partial<Record<AdjustmentKey|EffectKey,number>> {
  lut?: CubeLut;
  lutMix?: number;
  mirror?: boolean;
  chromaKey?: boolean;
  mask?: 'none'|'rectangle'|'ellipse'|'linear';
  maskX?: number;
  maskY?: number;
  maskWidth?: number;
  maskHeight?: number;
  maskInvert?: boolean;
  blend?: Blend;
}
export const ADJUSTMENTS: [AdjustmentKey,string,number,number][] = [
  ['brightness','Brightness',-100,100], ['contrast','Contrast',-100,100],
  ['saturation','Saturation',-100,100], ['temperature','Temperature',-100,100],
  ['tint','Tint',-100,100], ['exposure','Exposure',-100,100],
  ['highlights','Highlights',-100,100], ['shadows','Shadows',-100,100],
  ['vignette','Vignette',0,100], ['sharpen','Sharpen',0,100], ['blur','Blur',0,100],
];
export const EFFECTS: [EffectKey,string][] = [
  ['mosaic','Mosaic'],['glitch','Glitch'],['rgbSplit','RGB split'],['grain','Film grain'],['zoomShake','Zoom shake'],
  ['keyTolerance','Chroma key tolerance'],['keySpill','Chroma key spill'],['maskFeather','Mask feather'],
];
export const FILTERS: Record<string,ClipLook> = {
  Neutral: {}, Warm: {temperature:35,saturation:12,contrast:10},
  Cool: {temperature:-35,tint:5,contrast:12}, Mono: {saturation:-100,contrast:15},
  Vintage: {temperature:25,saturation:-30,contrast:-15,vignette:30,grain:12},
  Cinema: {contrast:24,temperature:-12,highlights:-20,shadows:8,vignette:25},
};
const clamp = (v:number,a=0,b=1) => Math.max(a, Math.min(b,v));
export function numeric(value:unknown,min:number,max:number,fallback:number) {
  return typeof value==='number'&&Number.isFinite(value)?clamp(value,min,max):fallback;
}
export function lookValue(look: ClipLook|undefined,key: AdjustmentKey|EffectKey,min=0,max=100,defaultValue=0) {
  return numeric(look?.[key],min,max,defaultValue);
}
export function needsVisualProcessing(look?: ClipLook): boolean {
  return !!look && (ADJUSTMENTS.some(([k,,a,b])=>lookValue(look,k,a,b)!==0) ||
    EFFECTS.slice(0,5).some(([k])=>lookValue(look,k)!==0) || !!look.lut || !!look.mirror ||
    !!look.chromaKey || (!!look.mask && look.mask!=='none'));
}
export function applyPreset(look: ClipLook, name: string): ClipLook {
  if (!Object.hasOwn(FILTERS,name)) return look;
  const cleaned = { ...look };
  for (const [key] of ADJUSTMENTS) delete cleaned[key];
  delete cleaned.grain;
  return { ...cleaned, ...FILTERS[name] };
}
/** Read 3D .cube, enforcing bounds and exact row count; 1D shapers are not supported. */
export function parseCube(text: string, name='Imported LUT'): CubeLut {
  let title=name, size=0;
  let domainMin:[number,number,number]=[0,0,0],domainMax:[number,number,number]=[1,1,1];
  const values:number[]=[];
  for (const raw of text.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    const line=raw.trim();
    if (!line || line.startsWith('#')) continue;
    const titleMatch=line.match(/^TITLE\s+"([^"]*)"\s*(?:#.*)?$/i);
    if (titleMatch) {title=titleMatch[1]; continue;}
    const parts=line.split('#',1)[0].trim().split(/\s+/);
    const [key,...args]=parts;
    if (key==='LUT_3D_SIZE') {
      size=Number(args[0]); if (args.length!==1||!Number.isInteger(size)||size<2||size>65) throw new Error('3D LUT grid must be 2–65.');
    } else if (key==='DOMAIN_MIN'||key==='DOMAIN_MAX') {
      const nums=args.map(Number);
      if(nums.length!==3||!nums.every(Number.isFinite)) throw new Error('Invalid LUT domain.');
      if(key==='DOMAIN_MIN') domainMin=nums as [number,number,number]; else domainMax=nums as [number,number,number];
    } else {
      const nums=parts.map(Number);
      if(!size||nums.length!==3||!nums.every(Number.isFinite)||values.length>=size**3*3) throw new Error('Invalid or unsupported .cube data.');
      for (const n of nums) values.push(Math.round(clamp(n)*255));
    }
  }
  if (!size||values.length!==size**3*3||domainMin.some((v,i)=>v>=domainMax[i])) throw new Error('Incomplete LUT or invalid domain.');
  let binary='';
  for(let i=0;i<values.length;i+=8192) binary+=String.fromCharCode(...values.slice(i,i+8192));
  return {title,size,domainMin,domainMax,rgb:btoa(binary)};
}
export function cubeBytes(lut: CubeLut) {
  if (!Number.isInteger(lut.size)||lut.size<2||lut.size>65||
    !Array.isArray(lut.domainMin)||!Array.isArray(lut.domainMax)||lut.domainMin.length!==3||lut.domainMax.length!==3||
    !lut.domainMin.every((v,i)=>Number.isFinite(v)&&Number.isFinite(lut.domainMax[i])&&v<lut.domainMax[i])) throw new Error('Invalid LUT data.');
  const raw=atob(lut.rgb);
  if(raw.length!==lut.size**3*3) throw new Error('Invalid LUT length.');
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
