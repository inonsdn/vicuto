import { useEffect, useRef, useState } from 'react';
import type { MediaItem } from '../types';
import {
  driveDownloadUrl, driveFolderShareUrl, driveShareUrl, importDriveVideo, listDriveFolderVideos, parseDriveTarget, DriveImportError,
  type DriveFolderVideo, type DriveProgress,
} from '../lib/driveVideo';
import { Dialog } from './Dialog';

interface Props {
  onClose: () => void;
  onImported: (file: File, signal: AbortSignal) => Promise<MediaItem>;
  onAddToTimeline: (item: MediaItem) => void;
}

type Phase = 'form' | 'listing' | 'select' | 'download' | 'probe' | 'done';
type Failure = { video: DriveFolderVideo; message: string };
const configuredKey = (import.meta.env.VITE_GOOGLE_DRIVE_API_KEY as string | undefined)?.trim();
const mb = (bytes: number) => bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + ' GB' : (bytes / 1e6).toFixed(1) + ' MB';
const countText = (count: number) => `${count} video${count === 1 ? '' : 's'}`;
const messageOf = (err: unknown) => err instanceof DriveImportError ? err.message : `Could not import this video: ${err instanceof Error ? err.message : 'Unknown error'}`;

function validTarget(url: string) {
  try { return parseDriveTarget(url); } catch { return undefined; }
}

export function DriveVideoDialog({ onClose, onImported, onAddToTimeline }: Props) {
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [phase, setPhase] = useState<Phase>('form');
  const [progress, setProgress] = useState<DriveProgress>({ loaded: 0 });
  const [error, setError] = useState('');
  const [fallback, setFallback] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [videos, setVideos] = useState<DriveFolderVideo[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [failures, setFailures] = useState<Failure[]>([]);
  const [batchMode, setBatchMode] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState<number>();
  const [current, setCurrent] = useState<{ name: string; index: number; total: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (phase !== 'select') return;
    let active = true;
    navigator.storage?.estimate?.().then(({quota, usage}) => {
      if (active && quota !== undefined && usage !== undefined) setStorageAvailable(Math.max(0, quota - usage));
    }).catch(() => {});
    return () => { active = false; };
  }, [phase]);
  const busy = phase === 'listing' || phase === 'download' || phase === 'probe';
  const target = validTarget(url);
  const folderLink = target?.kind === 'folder';
  const chosen = videos.filter((video) => video.canDownload && selected.has(video.id));
  const totalBytes = chosen.every((video) => video.size !== undefined)
    ? chosen.reduce((sum, video) => sum + (video.size ?? 0), 0) : undefined;
  const apiKey = configuredKey || key.trim();
  const nativeUrl = target && (target.kind === 'folder' ? driveFolderShareUrl(target) : driveDownloadUrl(target));

  function close() {
    abort.current?.abort();
    onClose();
  }

  async function download(link: string, controller: AbortController) {
    setProgress({ loaded: 0 });
    setPhase('download');
    const file = await importDriveVideo(link, { apiKey, signal: controller.signal, onProgress: setProgress });
    controller.signal.throwIfAborted();
    setPhase('probe');
    const result = await onImported(file, controller.signal);
    controller.signal.throwIfAborted();
    return result;
  }

  async function importDownloaded(file: File) {
    if (abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    setError('');
    setFallback(target?.kind === 'file' ? driveShareUrl(target) : '');
    setBatchMode(false);
    setItems([]);
    setFailures([]);
    setCurrent(null);
    setProgress({ loaded: file.size, total: file.size });
    setPhase('probe');
    try {
      const result = await onImported(file, controller.signal);
      controller.signal.throwIfAborted();
      setItems([result]);
      setPhase('done');
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(messageOf(err));
      setPhase('form');
    } finally {
      if (abort.current === controller) abort.current = null;
    }
  }

  async function start() {
    if (abort.current) return;
    setError('');
    setFallback('');
    let target;
    try { target = parseDriveTarget(url); }
    catch (err) { setError(err instanceof Error ? err.message : 'Invalid Google Drive link.'); return; }
    const folder = target.kind === 'folder';
    const share = folder ? driveFolderShareUrl(target) : driveShareUrl(target);
    setFallback(share);
    setBatchMode(folder);
    setItems([]);
    setFailures([]);
    setCurrent(null);
    if (folder && !apiKey) {
      setError('A Google Drive API key is required to list videos in a shared folder.');
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    try {
      if (folder) {
        setPhase('listing');
        const list = await listDriveFolderVideos(url, { apiKey, signal: controller.signal });
        controller.signal.throwIfAborted();
        setVideos(list);
        setSelected(new Set());
        setPhase('select');
      } else {
        const result = await download(url, controller);
        setItems([result]);
        setPhase('done');
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(folder && !(err instanceof DriveImportError) ? 'Could not list this Drive folder. Check the link and try again.' : messageOf(err));
      setPhase('form');
    } finally {
      if (abort.current === controller) abort.current = null;
    }
  }

  async function runBatch(batch: DriveFolderVideo[], previous: MediaItem[] = []) {
    if (abort.current || !batch.length) return;
    const controller = new AbortController();
    abort.current = controller;
    setItems(previous);
    setFailures([]);
    const imported = [...previous];
    const failed: Failure[] = [];
    try {
      for (let i = 0; i < batch.length; i++) {
        if (controller.signal.aborted) return;
        const video = batch[i];
        setCurrent({ name: video.name, index: i + 1, total: batch.length });
        try {
          const item = await download(driveShareUrl(video), controller);
          imported.push(item);
          setItems([...imported]);
        } catch (err) {
          if (controller.signal.aborted) return;
          failed.push({ video, message: messageOf(err) });
          setFailures([...failed]);
        }
      }
      if (!controller.signal.aborted) setPhase('done');
    } finally {
      if (abort.current === controller) abort.current = null;
    }
  }

  const pct = progress.total ? Math.min(100, Math.round(progress.loaded / progress.total * 100)) : undefined;
  return (
    <Dialog title="Import video from Google Drive" id="drive-title" onClose={close} busy={busy}>
      {phase === 'form' && (
        <form className="drive-import-form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <div className="field">
            <label htmlFor="drive-url">Google Drive video or folder link</label>
            <input id="drive-url" className={'text' + (error ? ' bad' : '')} type="text" inputMode="url"
              placeholder="Paste a video or folder sharing link" value={url}
              onChange={(e) => { setUrl(e.target.value); setError(''); setFallback(''); }}
              aria-describedby={error ? 'drive-error' : 'drive-help'} />
            {error && <span className="err" id="drive-error" role="alert">{error}</span>}
          </div>
          <p className="note" id="drive-help">Paste a video or folder link shared with Anyone with the link. You can download the original files from Drive without an API key.</p>
          {nativeUrl && (
            <div className="field">
              <a className="btn primary lg" href={nativeUrl} target="_blank" rel="noopener noreferrer">
                {folderLink ? 'Open folder in Google Drive' : 'Download video from Google Drive'}
              </a>
              {folderLink ? (
                <p className="note">Select videos in Drive and download them. If Drive creates a ZIP, extract it first. Then close this dialog and use Import file in the source bin to select multiple videos.</p>
              ) : (
                <>
                  <p className="note">Google may ask you to confirm the download. If it does not start, <a href={target && driveShareUrl(target)} target="_blank" rel="noopener noreferrer">Open in Google Drive</a>. Once the download finishes, select the file below.</p>
                  <label htmlFor="drive-downloaded-file">Import downloaded video</label>
                  <input id="drive-downloaded-file" type="file" accept="video/*,.mp4,.m4v,.mov,.webm,.mkv,.avi,.ogv,.mpeg,.mpg,.3gp"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (file) void importDownloaded(file);
                    }} />
                </>
              )}
            </div>
          )}
          {!configuredKey && (
            <div className="field">
              <label htmlFor="drive-key">Google Drive API key ({folderLink ? 'for automatic folder listing' : 'optional'})</label>
              <input id="drive-key" className="text" type="password" autoComplete="off" value={key}
                onChange={(e) => { setKey(e.target.value); setError(''); }} placeholder="Browser API key" />
              <p className="note">{folderLink ? 'Only needed to list and automatically import folder videos inside Cutline.' : 'Optional for automatic import; native downloads do not need a key.'} If using a key, enable the Google Drive API and authorize your website. The key is not saved.</p>
            </div>
          )}
          {error && fallback && folderLink && <p className="note"><a href={fallback} target="_blank" rel="noopener noreferrer">Open in Google Drive</a> to download the videos manually, then use Import file.</p>}
          <div className="actions">
            <button className="btn lg" type="button" onClick={close}>Cancel</button>
            <button className={apiKey ? 'btn primary lg' : 'btn lg'} type="submit" disabled={folderLink && !apiKey}>{folderLink ? 'Choose videos' : apiKey ? 'Import video' : 'Try direct import'}</button>
          </div>
        </form>
      )}
      {phase === 'select' && (
        <>
          <div className="drive-selection-heading">
            <div><strong>Select videos</strong><p className="note">{countText(videos.length)} in this folder. Subfolders are not included.</p></div>
            <div className="drive-selection-tools">
              <button type="button" className="btn sm" onClick={() => setSelected(new Set(videos.filter((video) => video.canDownload).map((video) => video.id)))} disabled={!videos.some((video) => video.canDownload)}>Select all</button>
              <button type="button" className="btn sm" onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</button>
            </div>
          </div>
          {videos.length ? (
            <div className="drive-file-list" role="group" aria-label="Videos in shared Drive folder">
              {videos.map((video) => (
                <label className={'drive-file-choice' + (!video.canDownload ? ' disabled' : '')} key={video.id}>
                  <input type="checkbox" checked={selected.has(video.id)} disabled={!video.canDownload}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      setSelected((old) => {
                        const next = new Set(old);
                        if (checked) next.add(video.id); else next.delete(video.id);
                        return next;
                      });
                    }} />
                  <span className="drive-file-name" title={video.name}>{video.name}</span>
                  <span className="sub drive-file-size">{video.canDownload ? (video.size ? mb(video.size) : 'Unknown size') : 'Downloads disabled'}</span>
                </label>
              ))}
            </div>
          ) : <p className="note">No downloadable video files were found at this folder level.</p>}
          <p className="note" aria-live="polite">{countText(chosen.length)} selected{chosen.length && totalBytes !== undefined ? ' · ' + mb(totalBytes) : ''}. Videos download one at a time.</p>
          {storageAvailable !== undefined && <p className="note">Estimated browser storage available: {mb(storageAvailable)}.</p>}
          {totalBytes !== undefined && storageAvailable !== undefined && totalBytes > storageAvailable && <p className="err" role="alert">The selected videos exceed estimated browser storage. Select fewer videos or free some space before importing.</p>}
          <div className="actions">
            <button className="btn lg" onClick={() => { setPhase('form'); setError(''); }}>Back</button>
            <button className="btn primary lg" disabled={!chosen.length} onClick={() => void runBatch(chosen)}>Import selected videos</button>
          </div>
        </>
      )}
      {phase === 'listing' && (
        <>
          <p role="status">Listing videos in the shared folder…</p>
          <progress aria-label="Listing videos" style={{ width: '100%' }} />
          <div className="actions"><button className="btn lg" onClick={close}>Cancel import</button></div>
        </>
      )}
      {(phase === 'download' || phase === 'probe') && (
        <>
          {current && <div className="drive-current"><strong>Video {current.index} of {current.total}</strong><span>{current.name}</span></div>}
          <p role="status">{phase === 'probe' ? 'Reading and saving the video…' : 'Downloading original video…'}</p>
          <progress aria-label="Downloading video" max={100} value={phase === 'probe' ? 100 : pct} style={{ width: '100%' }} />
          <span className="tc sub" style={{ fontSize: 12 }}>{mb(progress.loaded)}{progress.total ? ' / ' + mb(progress.total) : ''}</span>
          {batchMode && <span className="note">{countText(items.length)} added{failures.length ? ` · ${failures.length} failed` : ''}. Cancel stops the current and remaining downloads; completed imports are kept.</span>}
          <div className="actions"><button className="btn lg" onClick={close}>Cancel import</button></div>
        </>
      )}
      {phase === 'done' && !batchMode && items[0] && (
        <>
          <div className="result">
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{items[0].name}</span>
              <span className="sub">Added to the source bin · {items[0].meta}</span>
            </span>
          </div>
          <div className="actions">
            <button className="btn lg" onClick={close}>Done</button>
            <button className="btn primary lg" onClick={() => { onAddToTimeline(items[0]); close(); }}>Add to timeline</button>
          </div>
        </>
      )}
      {phase === 'done' && batchMode && (
        <>
          <div className="drive-batch-summary" role="status"><strong>{countText(items.length)} added to the source bin</strong>
            {!!failures.length && <span className="sub">{failures.length} could not be imported. Completed videos are ready to edit.</span>}
          </div>
          <div className="drive-file-list" aria-label="Import results">
            {items.map((item) => <div className="drive-file-result" key={item.id}><span className="drive-file-name">{item.name}</span><span className="sub">Added</span></div>)}
            {failures.map(({video, message}) => <div className="drive-error-result" key={video.id}><strong>{video.name}</strong><span className="err">{message}</span></div>)}
          </div>
          <div className="actions">
            {!!failures.length && <button className="btn lg" onClick={() => void runBatch(failures.map((failure) => failure.video), items)}>Retry failed</button>}
            <button className="btn primary lg" onClick={close}>Done</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
