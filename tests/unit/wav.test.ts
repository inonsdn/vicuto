import { describe, expect, it } from 'vitest';
import { encodeWav, readWavHeader } from '../../src/lib/wav';
import { fmtDb, fmtPrecise, fmtShort, fmtTC } from '../../src/lib/time';
import { wavNameFor, checkUrl } from '../../src/lib/urlAudio';

describe('encodeWav', () => {
  it('writes a valid 16-bit stereo header and clamps samples', () => {
    const l = new Float32Array([0, 1, -1, 2]);
    const r = new Float32Array([0.5, -0.5, NaN, -2]);
    const buf = encodeWav([l, r], 44100);
    expect(readWavHeader(buf)).toEqual({ riff: 'RIFF', wave: 'WAVE', channels: 2, sampleRate: 44100, bitsPerSample: 16, dataSize: 16 });
    const v = new DataView(buf);
    expect(v.getInt16(44 + 2, true)).toBe(16384); // r[0]
    expect(v.getInt16(44 + 4, true)).toBe(32767); // l[1]
    expect(v.getInt16(44 + 8, true)).toBe(-32768); // l[2]
    expect(v.getInt16(44 + 10, true)).toBe(0); // NaN
    expect(buf.byteLength).toBe(44 + 16);
  });
});

describe('formatting', () => {
  it('formats times', () => {
    expect(fmtShort(75.4)).toBe('1:15');
    expect(fmtShort(3725)).toBe('1:02:05');
    expect(fmtTC(75.13)).toBe('00:01:15.13');
    expect(fmtPrecise(75.44)).toBe('1:15.4');
    expect(fmtPrecise(5)).toBe('0:05.0');
  });
  it('formats volume', () => {
    expect(fmtDb(0, false)).toBe('0 dB');
    expect(fmtDb(-6, false)).toBe('−6 dB');
    expect(fmtDb(3, false)).toBe('+3 dB');
    expect(fmtDb(3, true)).toBe('Muted');
  });
});

describe('URL import helpers', () => {
  it('accepts only http(s) links', () => {
    expect(checkUrl('https://a.com/x.mp3')).not.toBeNull();
    expect(checkUrl('ftp://a.com/x.mp3')).toBeNull();
    expect(checkUrl('not a url')).toBeNull();
  });
  it('names the wav after the file', () => {
    expect(wavNameFor(new URL('https://a.com/music/My%20Song.mp3?x=1'))).toBe('My Song.wav');
    expect(wavNameFor(new URL('https://a.com/'))).toBe('audio.wav');
    expect(wavNameFor(new URL('https://a.com/dl'), 'attachment; filename="beat.ogg"')).toBe('beat.wav');
  });
});
