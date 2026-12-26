import { useRef, useState } from 'react';
import type { MediaItem } from '../types';
import { mediaStore } from '../lib/mediaStore';
import { fmtShort } from '../lib/time';
import { IDownload, ILink, IPlus, ITrash, IUpload } from './Icons';
import { DRAG_MIME, dragState } from './dragState';


type Filter = 'all' | 'video' | 'audio' | 'image';

interface Props {
  media: MediaItem[];
  usage: Map<string, number>;
  highlight: string | null;
  busy: number;
  onFiles: (files: File[]) => unknown;
  onAdd: (m: MediaItem) => void;
  onOpenUrl: () => void;
  onOpenDrive: () => void;
  onRelink: (m: MediaItem, f: File) => void;
  onRemove: (m: MediaItem) => void;
}

export function SourceBin({ media, usage, highlight, busy, onFiles, onAdd, onOpenUrl, onOpenDrive, onRelink, onRemove }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [over, setOver] = useState(false);
  const relinkRef = useRef<HTMLInputElement>(null);
  const relinkTarget = useRef<MediaItem | null>(null);
  const list = media.filter((m) => filter === 'all' || m.kind === filter);

  return (
    <section aria-label="Source bin" className="bin">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h2 className="panel-h">Source bin</h2>
        <span className="sub" style={{ fontSize: 12 }}>
          {busy > 0 ? `Importing ${busy}…` : `${media.length} ${media.length === 1 ? 'file' : 'files'}`}
        </span>
      </div>
      <div
        className={'bin-import' + (over ? ' drag' : '')}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={() => setOver(false)} // the page-wide drop handler imports the files
      >
        <div className="row">
          <label className="upl">
            <IUpload />
            Import file
            <input
              className="sr"
              type="file"
              multiple
              accept="video/*,audio/*,.mov,.mkv,.wav,.mp3,.m4a,.ogg,.flac,image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
              data-testid="import-file"
              onChange={(e) => {
                onFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </label>
          <button className="btn lg" style={{ flex: '1 1 150px', fontWeight: 500 }} onClick={onOpenUrl}>
            <ILink />
            Import audio from URL
          </button>
          <button className="btn lg" style={{ flex: '1 1 150px', fontWeight: 500 }} onClick={onOpenDrive}>
            <ILink />
            Import video from Google Drive
          </button>
        </div>
        <span className="hint">Video, audio, PNG, JPG, WebP, GIF, or drop files here</span>
      </div>
      <div role="group" aria-label="Filter" className="chips">
        {(
          [
            ['all', 'All'],
            ['video', 'Video'],
            ['audio', 'Audio'],
            ['image', 'Image'],
          ] as [Filter, string][]
        ).map(([k, l]) => (
          <button key={k} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {l}
          </button>
        ))}
      </div>
      <input
        ref={relinkRef}
        className="sr"
        type="file"
        accept="video/*,audio/*,image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && relinkTarget.current) onRelink(relinkTarget.current, f);
          e.target.value = '';
        }}
      />
      {list.length === 0 ? (
        <p className="empty">{media.length ? 'Nothing of this type yet.' : 'Import video, audio or images to start. Then press + or drag a file onto the timeline.'}</p>
      ) : (
        <ul className="bin-list" aria-label="Source files">
          {list.map((m) => {
            const rt = mediaStore.get(m.id);
            const n = usage.get(m.id) ?? 0;
            return (
              <li
                key={m.id}
                className={'bin-item' + (highlight === m.id ? ' new' : '') + (m.available ? '' : ' missing')}
                draggable={m.available}
                onDragStart={(e) => {
                  dragState.media = m;
                  e.dataTransfer.setData(DRAG_MIME, m.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onDragEnd={() => (dragState.media = null)}
                data-testid="bin-item"
              >
                <span
                  className="thumb"
                  style={{ backgroundColor: m.kind === 'audio' ? '#5C4A1E' : '#34495E', backgroundImage: rt?.thumb ? `url(${rt.thumb})` : undefined }}
                >
                  <span className="tc">{m.kind === 'image' ? 'Image' : fmtShort(m.duration)}</span>
                </span>
                <span className="info">
                  <span className="ellip" style={{ fontWeight: 500 }} title={m.name}>
                    {m.name}
                  </span>
                  <span className="sub ellip">
                    {m.kind === 'video' ? (m.hasAudio ? 'Video + sound' : 'Video') : m.kind === 'image' ? 'Image' : 'Audio'} · {m.meta}
                  </span>
                  {!m.available ? (
                    <span className="used">{busy > 0 ? 'Loading…' : m.sourceUrl ? 'Downloading again…' : 'File missing: use Find file'}</span>
                  ) : n > 0 ? (
                    <span className="used">
                      Used {n} {n === 1 ? 'time' : 'times'}
                    </span>
                  ) : null}
                </span>
                {n === 0 && (
                  <button className="btn icon s34 danger" onClick={() => onRemove(m)} aria-label={`Remove ${m.name} from the source bin`} title="Remove from the source bin">
                    <ITrash />
                  </button>
                )}
                {m.available && m.sourceUrl && rt && (
                  <a className="btn icon s34" href={rt.url} download={m.name} aria-label={`Download ${m.name}`} title="Download the WAV file" draggable={false}>
                    <IDownload />
                  </a>
                )}
                {m.available ? (
                  <button className="btn icon s34" onClick={() => onAdd(m)} aria-label={`Add ${m.name} to timeline`} title="Add to timeline">
                    <IPlus />
                  </button>
                ) : !m.sourceUrl ? (
                  <button
                    className="btn sm"
                    onClick={() => {
                      relinkTarget.current = m;
                      relinkRef.current?.click();
                    }}
                    aria-label={`Find the file ${m.name}`}
                  >
                    Find file
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
