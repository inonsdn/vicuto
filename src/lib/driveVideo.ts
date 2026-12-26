/** Browser-only Google Drive import. Never sends a Drive link or credential to a proxy. */
export interface DriveLink {
  id: string;
  resourceKey?: string;
}
export interface DriveTarget extends DriveLink {
  kind: 'file' | 'folder';
}
export interface DriveFolderVideo extends DriveLink {
  name: string;
  mimeType: string;
  size?: number;
  canDownload: boolean;
}
export interface DriveProgress {
  loaded: number;
  total?: number;
}
export interface DriveImportOptions {
  apiKey?: string;
  signal?: AbortSignal;
  onProgress?: (p: DriveProgress) => void;
  /** Injectable for deterministic tests. */
  fetcher?: typeof fetch;
}
export class DriveImportError extends Error {}

const ID = /^[A-Za-z0-9_-]{5,256}$/;
const KEY = /^[A-Za-z0-9_-]{1,256}$/;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|ogv|mpeg|mpg|3gp)$/i;
const EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi', 'video/ogg': 'ogv', 'video/mpeg': 'mpeg', 'video/3gpp': '3gp',
};
const MIME_FOR_EXT: Record<string, string> = {
  mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',mkv:'video/x-matroska',
  avi:'video/x-msvideo',ogv:'video/ogg',mpeg:'video/mpeg',mpg:'video/mpeg','3gp':'video/3gpp',
};

/** Only HTTPS single-file and folder links on Google's actual Drive hosts are accepted. */
export function parseDriveTarget(raw: string): DriveTarget {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new DriveImportError('Paste a Google Drive video or folder sharing link.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
    !['drive.google.com','drive.usercontent.google.com'].includes(url.hostname)) {
    throw new DriveImportError('Use an HTTPS link from drive.google.com.');
  }
  let id: string | null = null;
  let kind: DriveTarget['kind'] = 'file';
  if (url.hostname === 'drive.google.com') {
    const folder = /^\/(?:drive\/(?:u\/\d+\/)?)?folders\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
    if (folder || /^\/folderview\/?$/.test(url.pathname)) {
      kind = 'folder';
      id = folder?.[1] ?? url.searchParams.get('id');
    } else {
      const match = /^\/file\/d\/([A-Za-z0-9_-]+)(?:\/(?:view|preview|edit))?\/?$/.exec(url.pathname);
      id = match?.[1] ?? (/^\/(?:open|uc|download)\/?$/.test(url.pathname) ? url.searchParams.get('id') : null);
    }
  } else if (/^\/download\/?$/.test(url.pathname)) id = url.searchParams.get('id');
  if (!id || !ID.test(id)) throw new DriveImportError('This is not a valid Google Drive video or folder link.');
  const resourceKey = url.searchParams.get('resourcekey') ?? url.searchParams.get('resourceKey') ?? undefined;
  if (resourceKey && !KEY.test(resourceKey)) throw new DriveImportError('The Drive link has an invalid resource key. Copy the sharing link again.');
  return {kind, id, resourceKey};
}

/** Single-file compatibility helper. Folder downloads must explicitly select individual videos. */
export function parseDriveLink(raw: string): DriveLink {
  const {kind, id, resourceKey} = parseDriveTarget(raw);
  if (kind === 'folder') throw new DriveImportError('This is a folder link. Choose the individual videos to import.');
  return {id, resourceKey};
}

export function driveFolderShareUrl(link: DriveLink): string {
  const url = new URL(`https://drive.google.com/drive/folders/${link.id}`);
  if (link.resourceKey) url.searchParams.set('resourcekey', link.resourceKey);
  return url.href;
}

export function driveShareUrl(link: DriveLink): string {
  const url = new URL(`https://drive.google.com/file/d/${link.id}/view`);
  if (link.resourceKey) url.searchParams.set('resourcekey',link.resourceKey);
  return url.href;
}

export function driveDownloadUrl(link: DriveLink): string {
  const url = new URL('https://drive.usercontent.google.com/download');
  url.searchParams.set('id',link.id);
  url.searchParams.set('export','download');
  url.searchParams.set('confirm','t');
  if (link.resourceKey) url.searchParams.set('resourcekey',link.resourceKey);
  return url.href;
}

function apiUrl(link: DriveLink, apiKey: string, media: boolean): string {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${link.id}`);
  url.searchParams.set('key',apiKey);
  url.searchParams.set('supportsAllDrives','true');
  if (media) url.searchParams.set('alt','media');
  else url.searchParams.set('fields','id,name,mimeType,size,capabilities(canDownload)');
  return url.href;
}

function safeName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g,'_').trim().slice(0,220);
}

export function dispositionName(value: string | null): string {
  if (!value) return '';
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(value)?.[1];
  if (encoded) {
    try { return safeName(decodeURIComponent(encoded.trim())); } catch { /* fall back */ }
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(value);
  return safeName(plain?.[1] ?? plain?.[2] ?? '');
}

const contentType = (value?: string | null) => (value ?? '').split(';')[0].trim().toLowerCase();
const isBinary = (type: string) => !type || type === 'application/octet-stream' || type === 'binary/octet-stream';
const isVideo = (name: string,type: string) => type.startsWith('video/') || (isBinary(type) && VIDEO_EXT.test(name));
function sizeOf(value?: string | null) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

async function checkedFetch(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try { response = await fetcher(url,init); }
  catch (err) {
    if (init.signal?.aborted || (err as Error).name === 'AbortError') throw err;
    throw new DriveImportError('Google Drive could not be reached from the browser. Check the connection, sharing settings, or download the video from Drive and import it as a file.');
  }
  if (response.ok) return response;
  // Do not expose a request URL or API key in errors.
  void response.body?.cancel().catch(() => {});
  if ([401,403,404].includes(response.status)) throw new DriveImportError('Drive refused access. Make sure the video is shared with Anyone with the link and that downloads are allowed. If using an API key, check its Drive API and website restrictions.');
  if (response.status === 429) throw new DriveImportError('Google Drive download quota or request limit was reached. Try again later.');
  throw new DriveImportError(`Google Drive returned HTTP ${response.status}. Try again or download the video manually.`);
}

/**
 * Public Drive folders can be listed with a browser API key. Fetch only immediate children;
 * nested folders and shortcuts are intentionally not followed. Preserve per-file resource keys
 * so link-protected videos can be fetched without authorization cookies.
 */
export async function listDriveFolderVideos(raw: string, options: Pick<DriveImportOptions, 'apiKey' | 'signal' | 'fetcher'> = {}): Promise<DriveFolderVideo[]> {
  const folder = parseDriveTarget(raw);
  if (folder.kind !== 'folder') throw new DriveImportError('Paste a Google Drive folder link to list videos.');
  const key = options.apiKey?.trim();
  if (!key) throw new DriveImportError('A Google Drive API key is required to list videos in a shared folder.');
  const {signal, fetcher = fetch} = options;
  signal?.throwIfAborted();
  const headers = new Headers();
  if (folder.resourceKey) headers.set('X-Goog-Drive-Resource-Keys', `${folder.id}/${folder.resourceKey}`);
  const init: RequestInit = {signal, mode: 'cors', credentials: 'omit', headers};
  const found = new Map<string, DriveFolderVideo>();
  const tokens = new Set<string>();
  let token: string | undefined;
  do {
    signal?.throwIfAborted();
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('key', key);
    url.searchParams.set('q', `'${folder.id}' in parents and trashed = false`);
    url.searchParams.set('fields', 'nextPageToken,incompleteSearch,files(id,name,mimeType,size,resourceKey,capabilities(canDownload))');
    url.searchParams.set('pageSize', '100');
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('includeItemsFromAllDrives', 'true');
    if (token) url.searchParams.set('pageToken', token);
    const response = await checkedFetch(fetcher, url.href, init);
    let page: {files?: unknown; nextPageToken?: unknown; incompleteSearch?: unknown};
    try { page = await response.json(); }
    catch { signal?.throwIfAborted(); throw new DriveImportError('Google Drive did not return a valid folder listing. Check the link and API key.'); }
    signal?.throwIfAborted();
    if (!page || typeof page !== 'object' || Array.isArray(page) ||
      (page.files !== undefined && !Array.isArray(page.files)) ||
      (page.nextPageToken !== undefined && typeof page.nextPageToken !== 'string')) {
      throw new DriveImportError('Google Drive did not return a valid folder listing.');
    }
    if (page.incompleteSearch === true) throw new DriveImportError('Google Drive returned an incomplete folder listing. Try again.');
    for (const value of (Array.isArray(page.files) ? page.files : [])) {
      if (!value || typeof value !== 'object') continue;
      const file = value as {id?: unknown; name?: unknown; mimeType?: unknown; size?: unknown; resourceKey?: unknown; capabilities?: {canDownload?: unknown}};
      if (typeof file.id !== 'string' || !ID.test(file.id) || found.has(file.id)) continue;
      if (typeof file.name !== 'string' || typeof file.mimeType !== 'string') continue;
      const name = safeName(file.name), mimeType = contentType(file.mimeType);
      if (!name || !isVideo(name, mimeType)) continue;
      const resourceKey = typeof file.resourceKey === 'string' && KEY.test(file.resourceKey) ? file.resourceKey : undefined;
      found.set(file.id, {
        id: file.id, name, mimeType, resourceKey,
        size: sizeOf(typeof file.size === 'string' ? file.size : undefined),
        canDownload: file.capabilities?.canDownload !== false,
      });
    }
    token = typeof page.nextPageToken === 'string' && page.nextPageToken ? page.nextPageToken : undefined;
    if (token) {
      if (tokens.has(token) || tokens.size >= 1000) throw new DriveImportError('Google Drive returned an invalid folder page token. Try again.');
      tokens.add(token);
    }
  } while (token);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}) || a.id.localeCompare(b.id));
}

async function sniffVideo(blob: Blob): Promise<string> {
  const a = new Uint8Array(await blob.slice(0,32).arrayBuffer());
  const ascii = (start: number, end: number) => String.fromCharCode(...a.slice(start,end));
  if (a.length >= 8 && ['ftyp','moov','mdat','wide','free'].includes(ascii(4,8))) return 'video/mp4';
  if (a.length >= 4 && a[0]===0x1a && a[1]===0x45 && a[2]===0xdf && a[3]===0xa3) return 'video/webm';
  if (ascii(0,4)==='RIFF' && ascii(8,12)==='AVI ') return 'video/x-msvideo';
  return '';
}

/**
 * Download a Drive video as a browser File. With a configured browser API key, use the public
 * Drive API (metadata + original binary). Without a key, try Drive's own download URL;
 * Google may block cross-origin direct downloads, in which case the dialog offers a manual path.
 */
export async function importDriveVideo(raw: string, options: DriveImportOptions = {}): Promise<File> {
  const link = parseDriveLink(raw);
  const {signal,onProgress,fetcher=fetch}=options;
  const apiKey=options.apiKey?.trim();
  signal?.throwIfAborted();
  const headers = new Headers();
  if (apiKey && link.resourceKey) headers.set('X-Goog-Drive-Resource-Keys',`${link.id}/${link.resourceKey}`);
  const init: RequestInit = {signal,mode:'cors',credentials:'omit',headers};
  let filename = '', mime = '', total: number | undefined;
  onProgress?.({loaded:0});
  if (apiKey) {
    const metadata = await checkedFetch(fetcher,apiUrl(link,apiKey,false),init);
    let info: {name?:string;mimeType?:string;size?:string;capabilities?:{canDownload?:boolean}};
    try { info = await metadata.json(); }
    catch { signal?.throwIfAborted(); throw new DriveImportError('Google Drive did not return valid file information. Check the link and API key.'); }
    if (!info || typeof info !== 'object') throw new DriveImportError('Google Drive did not return valid file information.');
    filename = safeName(typeof info.name==='string'?info.name:'');
    mime=contentType(typeof info.mimeType === 'string' ? info.mimeType : undefined);
    total=sizeOf(typeof info.size === 'string' ? info.size : undefined);
    if (!isVideo(filename,mime)) throw new DriveImportError('Choose a video file, not a folder, document, or audio file.');
    if (info.capabilities?.canDownload===false) throw new DriveImportError('The owner has disabled downloading this video.');
  }
  signal?.throwIfAborted();
  const response = await checkedFetch(fetcher,apiKey?apiUrl(link,apiKey,true):driveDownloadUrl(link),init);
  const responseType = contentType(response.headers.get('content-type'));
  if (!isBinary(responseType) && !responseType.startsWith('video/')) {
    void response.body?.cancel().catch(()=>{});
    throw new DriveImportError('Drive returned a web page or a non-video file instead of the video. Check sharing and download permissions, or open Drive to download it manually.');
  }
  if (!filename) filename=dispositionName(response.headers.get('content-disposition'));
  if (!mime || isBinary(mime)) mime=responseType;
  if (!isBinary(mime) && !isVideo(filename,mime)) {
    void response.body?.cancel().catch(()=>{});
    throw new DriveImportError('The Drive link does not point to a video.');
  }
  total=total??sizeOf(response.headers.get('content-length'));
  onProgress?.({loaded:0,total});
  let loaded=0;
  const stream=response.body?.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk,controller) {
      signal?.throwIfAborted();
      loaded+=chunk.byteLength;
      onProgress?.({loaded,total});
      controller.enqueue(chunk);
    },
  }));
  const blob=stream?await new Response(stream).blob():await response.blob();
  signal?.throwIfAborted();
  if (!blob.size) throw new DriveImportError('Google Drive returned an empty file.');
  if (isBinary(mime)) {
    mime = MIME_FOR_EXT[filename.split('.').pop()?.toLowerCase()??''] ?? await sniffVideo(blob);
    if (!mime) throw new DriveImportError('Could not identify a video in this Drive download. Use a supported video file.');
  }
  if (!filename || !VIDEO_EXT.test(filename)) filename=(filename||`drive-${link.id}`)+'.'+(EXTENSIONS[mime]??'mp4');
  onProgress?.({loaded:blob.size,total:blob.size});
  return new File([blob],filename,{type:mime});
}
