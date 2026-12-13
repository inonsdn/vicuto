# Cutline (vicuto)

A video editor that runs entirely in the browser. No server and no database: media files stay on your computer, and the project (timeline, clips, settings) is saved in the browser's localStorage.

## Features

- **Source bin**: import video and audio files (button, drag and drop, or paste files with Ctrl+V). Filter by All / Video / Audio. Each file shows how many times it is used.
- **Import audio from URL**: paste a direct link to MP3, M4A, OGG, WAV or MP4. The audio is downloaded, decoded and converted to a **WAV file (44.1 kHz, 16‑bit stereo)** and added to the source bin. The site must allow downloads from other websites (CORS); otherwise download the file and import it.
- **Timeline**: 2 video tracks (Video 2 is drawn over Video 1) and 2 audio tracks.
  - Add a file with **+** (end of track) or drag it from the bin to any place on a track. The same file can be used any number of times.
  - Drag clips to move them (also between tracks of the same kind), drag clip edges to trim or extend. Snap to clip edges, the playhead and the export range.
  - **Split** and **Remove** in the timeline toolbar act on the selected clip.
  - A video with sound shows its sound as a waveform strip under the clip. Change its loudness (−30 to +12 dB) or mute it in the Clip panel.
  - **Timeline length**: grows by itself when clips (added or pasted) go past the end, or by hand with −10s / +10s.
  - **Export range**: drag on the strip above the time ruler (drag its edges or middle to adjust), or use Set in / Set out.
  - Copy and paste a clip at the playhead (Ctrl+C / Ctrl+V). Undo / redo (Ctrl+Z / Ctrl+Shift+Z).
- **Clip panel**: source in / out (±1 s), duration, used part of the source, volume and mute.
- **Export MP4**: whole timeline or the selected range, 720p / 1080p / 4K, 24–60 fps, three quality levels. H.264 video and AAC audio, encoded in the browser with WebCodecs ([Mediabunny](https://mediabunny.dev)). Browsers without a native AAC encoder use a WASM one.

### Keyboard

Space play/pause · Shift+scroll move the timeline sideways · Ctrl+scroll zoom the timeline · S split · Delete remove · Ctrl+C / Ctrl+V copy / paste clip · I / O set range in / out · Home / End · Ctrl+Z / Ctrl+Shift+Z

### Limits

- After a reload the timeline comes back, but browsers cannot keep the media files themselves. Files are marked as missing: import them again (or use **Find file**) and they are relinked. Audio imported from a URL is downloaded again automatically.
- Export needs WebCodecs: a recent Chrome, Edge or Safari (Firefox support depends on version). Long or 4K exports are slow and use a lot of memory.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run test:e2e   # browser tests (Playwright, uses installed Google Chrome)
npm run build      # static site in dist/
```

The built `dist/` folder is a static site that can be hosted anywhere (GitHub Pages, Netlify, any web server).

## Code map

- `src/lib/timeline.ts` – pure timeline operations (add, move, trim, split, paste, snap, length, range)
- `src/engine/preview.ts` – playback: `<video>` elements drawn on a canvas, sound through Web Audio
- `src/engine/export.ts` – MP4 export (frame-accurate decode, mixing, encoding)
- `src/lib/urlAudio.ts`, `src/lib/audio.ts`, `src/lib/wav.ts` – URL import and WAV conversion
- `src/components/*` – UI (source bin, preview, clip panel, timeline, dialogs)
