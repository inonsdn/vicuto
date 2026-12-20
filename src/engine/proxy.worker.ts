import {
  ALL_FORMATS, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input,
  Mp4OutputFormat, Output, getFirstEncodableVideoCodec,
} from 'mediabunny';
import type { ProxyRequest, ProxyResult } from '../lib/proxyTypes';

const FPS = 30;
const BITRATE = 2_000_000;

async function buildProxy({ file, origin, duration, width, height }: ProxyRequest): Promise<ProxyResult> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  let output: Output | undefined;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('Cannot decode the source video.');
    const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height, bitrate: BITRATE });
    if (!codec) throw new Error('No compatible video encoder.');
    const sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 2 });
    const canvas = new OffscreenCanvas(width, height);
    const g = canvas.getContext('2d')!;
    const target = new BufferTarget();
    output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const source = new CanvasSource(canvas, { codec, bitrate: BITRATE, keyFrameInterval: 0.5 });
    output.addVideoTrack(source, { frameRate: FPS });
    await output.start();
    const frames = Math.max(1, Math.ceil(duration * FPS - 1e-9));
    function* times() {
      for (let i = 0; i < frames; i++) yield origin + i / FPS;
    }
    let frame = 0;
    for await (const wrapped of sink.canvasesAtTimestamps(times())) {
      if (wrapped) g.drawImage(wrapped.canvas, 0, 0, width, height);
      else {
        g.fillStyle = '#000000';
        g.fillRect(0, 0, width, height);
      }
      await source.add(frame++ / FPS, 1 / FPS);
    }
    source.close();
    await output.finalize();
    return { buffer: target.buffer!, width, height };
  } finally {
    input.dispose();
    if (output && output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
  }
}

self.onmessage = async (event: MessageEvent<ProxyRequest>) => {
  try {
    const result = await buildProxy(event.data);
    if ('buffer' in result) self.postMessage(result, { transfer: [result.buffer] });
    else self.postMessage(result);
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not generate proxy.' } satisfies ProxyResult);
  }
};
