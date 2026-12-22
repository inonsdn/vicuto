# Cutline (vicuto)

A video editor that runs entirely in the browser. No server and no database: media files stay on your computer, and the project (timeline, clips, settings) is saved in the browser's localStorage.

## Features

- **Source bin**: import video and audio files (button, drag and drop, or paste files with Ctrl+V). Filter by All / Video / Audio. Each file shows how many times it is used.
- **Import audio from URL**: paste a direct link to MP3, M4A, OGG, WAV or MP4. The audio is downloaded, decoded and converted to a **WAV file (44.1 kHz, 16‑bit stereo)** and added to the source bin. The site must allow downloads from other websites (CORS); otherwise download the file and import it.
- **Timeline**: dynamic video, audio and text tracks. Use **+ Add track** to create tracks, edit a track name directly, and move tracks up or down. The top visible track is painted over the tracks below it in preview and export.
  - Track controls: **M** mutes sound, **S** solos sound (including sound linked to video), **H** hides video/text without muting its audio, **L** locks clip editing (move/trim/split/delete, effects and volume). Mute takes precedence over solo.
  - Remove a track with **×** (confirm if it has clips); undo restores the track and its clips. Track layout, names and switches autosave with the project. Existing v1 projects migrate with their original track IDs and media.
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

Space play/pause · Shift+scroll move the timeline sideways · Ctrl+scroll zoom the timeline · S split selected unlocked clip · Delete remove unlocked clip / range · Ctrl+C / Ctrl+V copy / paste clip • T add text • R range tool / A select tool · I / O set range in / out · Home / End · Ctrl+Z / Ctrl+Shift+Z

### Limits

- Projects and track settings are saved locally; media files persist in OPFS / IndexedDB when browser storage is available. If a file is missing after reload, use **Find file** to relink it. URL audio can also be downloaded again automatically.
- One project per browser profile, 16:9 export, and no image clips or speed changes yet. More simultaneous video layers may require more memory and decoder resources.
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

### Precise timeline editing

- Shift-click clips or drag a marquee in empty timeline space to select several; drag and delete the selection together. Linked audio/video moves, trims, splits and deletes as a pair.
- **Ripple delete** (Shift+Delete) closes the selected duration on affected tracks; **Close gap** removes the gap before the selected clip. **Insert** drops split/open space; **Overwrite** replaces only the dropped interval; **Fit** keeps clips intact.
- **Roll** drags a shared boundary, keeping the outer edges fixed; **Slip** drags the source window without changing the clip's timeline position or duration. **Blade all** (Ctrl+B or S) splits at the playhead on every unlocked track.
- **Separate audio** creates a synchronized audio clip without duplicating sound. Unlink to edit clips independently, or select one video and one audio clip and choose Link. Edits that would desynchronize a linked pair require unlinking first. Locked tracks are not edited.

- Add timeline markers at the playhead; name and color them, and choose or click one to jump to it. Markers are snap targets. Up/Down navigate edit and marker times. Enter a timecode and press Go to jump, or choose Fit to zoom the timeline to its visible width.

- Select two or more clips and choose **Create compound** to nest their timing and tracks into one editable clip. Name it, move/trim it, or use Open compound (double-click) to edit the child timeline. Back to parent returns to the outer timeline; nested edits participate in undo/redo and autosave. Compound video/audio are rendered by expanding their nested content at preview and export time.
