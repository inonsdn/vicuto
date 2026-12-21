import { ALL_FORMATS, BlobSource, CanvasSink, Input, type WrappedCanvas } from 'mediabunny';

/**
 * Frames of one video file decoded with WebCodecs (Mediabunny). Used by the preview when the
 * browser's own <video> player can't play a file (for example HEVC/H.265 or ProRes in some
 * browsers), so the preview still shows the picture.
 */
export class DecodedSource {
  frame: WrappedCanvas | null = null;
  width = 0;
  height = 0;
  private input: Input;
  private onFrame: () => void;
  private sink: CanvasSink | null = null;
  private iter: AsyncGenerator<WrappedCanvas> | null = null;
  private iterFrom = 0;
  private next: WrappedCanvas | null = null;
  private want = 0;
  private playing = false;
  private looping = false;
  private seekToken = 0;
  private seekBusy = false;
  private sought: number | null = null;
  private dead = false;
  readonly ready: Promise<boolean>;

  constructor(file: Blob, onFrame: () => void) {
    this.onFrame = onFrame;
    this.input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const input = this.input;
    this.ready = (async () => {
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track || !(await track.canDecode())) return false;
        this.width = await track.getDisplayWidth();
        this.height = await track.getDisplayHeight();
        const s = Math.min(1, 1280 / Math.max(this.width, this.height));
        this.sink = new CanvasSink(track, { width: Math.round(this.width * s), height: Math.round(this.height * s), poolSize: 4 });
        return true;
      } catch {
        return false;
      }
    })();
  }

  /** Asks for the frame at file time t. While playing, frames are decoded in order. */
  request(t: number, playing: boolean) {
    this.want = t;
    this.playing = playing;
    if (!this.sink || this.dead) return;
    if (!playing) {
      this.stopIter();
      if (!this.seekBusy && (this.sought === null || Math.abs(t - this.sought) > 0.0001)) this.seekLatest();
      return;
    }
    this.seekToken++;
    this.sought = null;
    const cur = this.frame?.timestamp ?? -1;
    if (!this.iter || t < this.iterFrom - 0.05 || t > cur + 1.5) {
      this.stopIter();
      this.iter = this.sink.canvases(t);
      this.iterFrom = t;
    }
    if (!this.looping) this.loop();
  }

  private async seekLatest() {
    if (!this.sink || this.dead || this.seekBusy) return;
    this.seekBusy = true;
    try {
      while (!this.playing && !this.dead && (this.sought === null || Math.abs(this.want - this.sought) > 0.0001)) {
        const at = this.want;
        this.sought = at;
        const token = ++this.seekToken;
        const frame = await this.sink.getCanvas(at);
        if (this.dead || token !== this.seekToken || this.playing) break;
        if (frame) { this.frame = frame; this.onFrame(); }
      }
    } catch { /* frame may be unavailable */ }
    finally { this.seekBusy = false; }
  }

  private async loop() {
    this.looping = true;
    try {
      while (this.iter && this.playing && !this.dead) {
        if (!this.next) {
          const it = this.iter;
          const r = await it.next();
          if (it !== this.iter) continue;
          if (r.done) break;
          this.next = r.value;
        }
        if (this.next.timestamp <= this.want + 0.001) {
          this.frame = this.next;
          this.next = null;
          this.onFrame();
        } else {
          await new Promise((res) => requestAnimationFrame(res));
        }
      }
    } catch {
      /* decoding stopped */
    } finally {
      this.looping = false;
    }
  }

  private stopIter() {
    const it = this.iter;
    this.iter = null;
    this.next = null;
    it?.return(undefined).catch(() => {});
  }

  dispose() {
    this.dead = true;
    this.stopIter();
    this.input.dispose();
  }
}
