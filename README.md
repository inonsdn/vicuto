# Cutline (vicuto)

A video editor that runs entirely in the browser. No server and no database: media files stay on your computer, and the project (timeline, clips, settings) is saved in the browser's localStorage.

## Features

- **Source bin**: import video, audio and still image files (button, drag and drop, or paste files with Ctrl+V). Filter by All / Video / Audio / Image. Each file shows how many times it is used.
- **Import video from Google Drive**: paste a shared video or folder link. Download originals from Drive without an API key, or use the optional automatic import and folder selection workflows. Imported videos work like local files, including timeline editing and MP4 export. See Google Drive setup below.
- **Import audio from URL**: paste a direct link to MP3, M4A, OGG, WAV or MP4. The audio is downloaded, decoded and converted to a **WAV file (44.1 kHz, 16‑bit stereo)** and added to the source bin. The site must allow downloads from other websites (CORS); otherwise download the file and import it.
- **Timeline**: dynamic video, audio and text tracks. Use **+ Add track** to create tracks, edit a track name directly, and move tracks up or down. The top visible track is painted over the tracks below it in preview and export.
  - Track controls: **M** mutes sound, **S** solos sound (including sound linked to video), **H** hides video/text without muting its audio, **L** locks clip editing (move/trim/split/delete, effects and volume). Mute takes precedence over solo.
  - Remove a track with **×** (confirm if it has clips); undo restores the track and its clips. Track layout, names and switches autosave with the project. Existing v1 projects migrate with their original track IDs and media.
  - Add a file with **+** (end of track) or drag it from the bin to any place on a track. The same file can be used any number of times.
  - Add PNG, JPG/JPEG, WebP and GIF images to ordinary video tracks. A still starts at 5 seconds and either edge can be extended as far as the adjacent clips allow. Animated images display their first/default frame; transparency, crop, opacity, scale and rotation are preserved in preview and export.
  - Drag clips to move them (also between tracks of the same kind), drag clip edges to trim or extend. Snap to clip edges, the playhead and the export range.
  - **Split** and **Remove** in the timeline toolbar act on the selected clip.
  - A video with sound shows its sound as a waveform strip under the clip. Change its loudness (−30 to +12 dB) or mute it in the Clip panel.
  - **Timeline length**: grows by itself when clips (added or pasted) go past the end, or by hand with −10s / +10s.
  - **Export range**: drag on the strip above the time ruler (drag its edges or middle to adjust), or use Set in / Set out.
  - Copy and paste a clip at the playhead (Ctrl+C / Ctrl+V). Undo / redo (Ctrl+Z / Ctrl+Shift+Z).
- **Project settings**: choose 16:9, 9:16, 1:1, 4:5, 21:9, or a custom canvas (even dimensions 16–4096 px). Pick the background color and default frame rate. Preview, selection overlays and export share these settings; undo/redo and reload preserve them. Projects from v1 or v2 migrate to v3 without changing clips or media IDs.
- **Clip panel**: source in / out (±1 source s), duration, used part of the source, playback speed (0.25×–4×), volume and mute. Speed changes keep source in/out and clip start unchanged. Slowing down moves later clips on the same track only as needed to prevent overlaps; speeding up leaves a gap. The duration, trimming, waveform layout, scrubbing and MP4 export use the same source-time mapping.
- **Export MP4**: whole timeline or the selected range, 720p / 1080p (project size) / 4K (relative to project size, capped at 4096 px), 24–60 fps, three quality levels. H.264 video and AAC audio, encoded in the browser with WebCodecs ([Mediabunny](https://mediabunny.dev)). Browsers without a native AAC encoder use a WASM one.

### Audio automation

Drag the little handles on the audio band's upper corners to create fades. Alt+click in an audio band to add a volume key, drag its diamond vertically to edit the volume, or Alt+click the diamond to remove it. The Clip inspector exposes the same controls at the current playhead. Volume keys follow the source while clips are moved, trimmed or split. Preview and MP4 export share the same fade/volume automation.

### Animated keyframes

Select a video or text clip, seek to a point inside it, and add a diamond in the Keyframes panel. Change transform or text placement/opacity at another time to create an animated key. Use the arrow buttons to jump between keys, remove the current key, or select linear, ease-in, ease-out, or ease-in/out interpolation. The markers on the clip show key positions. Preview and export sample the same keys; moving, trimming and splitting keep the animation with the source.

### Keyboard

Space play/pause · Shift+scroll move the timeline sideways · Ctrl+scroll zoom the timeline · S split selected unlocked clip · Delete remove unlocked clip / range · Ctrl+C / Ctrl+V copy / paste clip • T add text • R range tool / A select tool · I / O set range in / out · Home / End · Ctrl+Z / Ctrl+Shift+Z

### Limits

- Projects and track settings are saved locally; media files persist in OPFS / IndexedDB when browser storage is available. If a file is missing after reload, use **Find file** to relink it. URL audio can also be downloaded again automatically.
- One project per browser profile. More simultaneous video layers may require more memory and decoder resources.
- Preview pitch is preserved for short changed-speed clips near the playhead when a bounded audio stretch is possible. Long, very short or far-future clips and exports use playback-rate resampling, which changes pitch. Audio and video still share the same timeline duration and source timestamps.
- Export needs WebCodecs: a recent Chrome, Edge or Safari (Firefox support depends on version). Long or 4K exports are slow and use a lot of memory.

### Google Drive video and folder import

1. In Google Drive, share the video or folder with **Anyone with the link** and allow downloads.
2. In Cutline, select **Import video from Google Drive** and paste the sharing link.
3. Without an API key, use the native download workflow below. With a key, for automatic import of a single video choose **Import video**. For a folder, choose **Choose videos**, review the file names and available storage estimate, select the videos you want (nothing is selected by default, or choose Select all), then choose **Import selected videos**.
4. Imported originals are saved locally in browser storage and are ready to edit and export. Folder batches download one video at a time. Failed files can be retried without reimporting successful ones; cancellation keeps completed files. Free browser storage if a file cannot be saved.

A Google Drive API key is required to list publicly shared folders ([Google's public folder listing documentation](https://developers.google.com/workspace/drive/api/guides/search-files#list-files-in-a-public-folder)) and recommended for cross-origin individual video imports. Enable the **Google Drive API** in a Google Cloud project and create a browser API key restricted to that API and the HTTP referrers of your Cutline deployment (and localhost for development). Set `VITE_GOOGLE_DRIVE_API_KEY` in your hosting environment before building, or enter the key in the import dialog. A browser API key is public in the built client: never use an unrestricted key or a service-account credential. Rebuild/redeploy after changing the environment variable.

Without a key, use **Download video from Google Drive** to open Google's native download, then select the downloaded file with **Import downloaded video**. Google may show its own download confirmation. For a folder, choose **Open folder in Google Drive**, select and download the videos, extract any ZIP files, and use **Import file** to select multiple videos. No API key or server proxy is needed for these browser downloads. **Try direct import** is also available for individual videos, but Google may block cross-origin requests. Folder listing includes immediate video files only (no nested folders or shortcuts). Private links, download-disabled files, and unsupported video codecs cannot be imported. The link and API key are not saved in project data, and video bytes travel directly from Google to your browser without any third-party proxy.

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

### Clip transitions

Select a clip with an adjacent clip on the same track. Choose Cross-dissolve, Dip to black/white, a directional wipe, Slide or Zoom in the transition controls (audio tracks offer audio crossfade). Set the duration or drag the right edge of the transition marker. To remove it, choose None. The marker also supports arrow-key resizing. Undo/redo and project saves include transitions. Locked tracks cannot be edited.

Transitions are centered on the cut and limited by both clip durations; clips retain their timeline positions. Available source handles extend the footage into the overlap. With no source handle, a continuous slowed edge sample supplies the overlap (linked audio follows this time mapping, so its pitch can change). All transition kinds crossfade linked audio; preview and export use the same mapping, compositor and gain ramps.

### Local projects and backups

Choose **Projects** in the editor to create, open, rename, duplicate, or delete a local project. Each project autosaves its own timeline and source list (including on project switch). Earlier single-project saves are migrated automatically. Duplicate projects share their browser-stored media without duplicating large files; changing a source in one project does not overwrite another project's file. Shared source files are deleted only when no project references them. **Export JSON** saves edits and media references, not the media files. Import that JSON to recover the timeline; in another browser you may need to relink media using Find file. Clearing site storage removes local projects and source files, so keep backups.
