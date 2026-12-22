import type { Clip, TransitionKind } from '../types';
import type { Ctx2D } from './compose';
import { paintPlanAt, progressAt, type TransitionWindow } from '../lib/transitions';

export class TransitionPainter {
  private a?: OffscreenCanvas;
  private b?: OffscreenCanvas;
  private c?: OffscreenCanvas;

  paint(g: Ctx2D, w: number, h: number, clips: readonly Clip[], windows: readonly TransitionWindow[], t: number,
        draw: (g: Ctx2D, clip: Clip) => void) {
    for (const layer of paintPlanAt(clips, windows, t)) {
      if (layer.clip) { draw(g, layer.clip); continue; }
      if (!this.a || this.a.width !== w || this.a.height !== h || !this.b || !this.c) {
        this.a = new OffscreenCanvas(w,h);
        this.b = new OffscreenCanvas(w,h);
        this.c = new OffscreenCanvas(w,h);
      }
      const a = this.a.getContext('2d')!;
      const b = this.b.getContext('2d')!;
      const c = this.c.getContext('2d')!;
      a.clearRect(0,0,w,h);
      b.clearRect(0,0,w,h);
      c.clearRect(0,0,w,h);
      const tr = layer.transition;
      draw(a,tr.left);
      draw(b,tr.right);
      compose(c,this.a,this.b,w,h,tr.transition.kind,progressAt(tr,t));
      // The composite belongs to one track; use its dominant clip's blend mode.
      g.save();
      g.globalCompositeOperation=(progressAt(tr,t)<0.5?tr.left:tr.right).look?.blend??'source-over';
      g.drawImage(this.c,0,0);
      g.restore();
    }
  }
}
function compose(g: Ctx2D, a: CanvasImageSource, b: CanvasImageSource, w: number, h: number, kind: TransitionKind, p: number) {
  g.save();
  if (kind === 'dissolve' || kind.startsWith('dip-') || kind === 'zoom') {
    if (kind.startsWith('dip-')) {
      g.globalAlpha = p < 0.5 ? 1 - 2*p : 2*p-1;
      g.drawImage(p < 0.5 ? a : b,0,0);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 1 - g.globalAlpha;
      g.fillStyle = kind === 'dip-white' ? '#fff' : '#000';
      g.fillRect(0,0,w,h);
    } else {
      g.globalAlpha = 1-p;
      g.drawImage(a,0,0);
      // Add premultiplied layers so transparent/transformed clips preserve lower tracks.
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = p;
      if (kind === 'zoom') {
        const scale = 0.6+0.4*p;
        g.drawImage(b,(w-w*scale)/2,(h-h*scale)/2,w*scale,h*scale);
      } else g.drawImage(b,0,0);
    }
  } else if (kind === 'slide') {
    g.drawImage(a,-w*p,0);
    g.drawImage(b,w*(1-p),0);
  } else {
    // Complementary clip rectangles avoid double opacity on translucent footage.
    const rect = kind === 'wipe-left' ? [w*(1-p),0,w*p,h] :
      kind === 'wipe-right' ? [0,0,w*p,h] :
      kind === 'wipe-up' ? [0,h*(1-p),w,h*p] : [0,0,w,h*p];
    g.save();
    g.beginPath(); g.rect(0,0,w,h); g.rect(rect[0],rect[1],rect[2],rect[3]); g.clip('evenodd');
    g.drawImage(a,0,0);
    g.restore();
    g.beginPath(); g.rect(rect[0],rect[1],rect[2],rect[3]); g.clip();
    g.drawImage(b,0,0);
  }
  g.restore();
}
