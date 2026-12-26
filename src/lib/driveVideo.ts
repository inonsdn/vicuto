/** Browser-only Google Drive import. Never sends a Drive link or credential to a proxy. */
export interface DriveLink {
  id: string;
  resourceKey?: string;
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

/** Only real HTTPS Drive single-file share/download URLs are accepted. */
export function parseDriveLink(raw: string): DriveLink {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new DriveImportError('Paste a Google Drive video sharing link.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
    !['drive.google.com','drive.usercontent.google.com'].includes(url.hostname)) {
    throw new DriveImportError('Use an HTTPS link from drive.google.com.');
  }
  if (/\/(folders|folderview)(\/|$)/i.test(url.pathname)) {
    throw new DriveImportError('This is a folder link. Open a video in Drive and copy its individual sharing link.');
  }
  let id: string | null = null;
  if (url.hostname === 'drive.google.com') {
    const match = /^\/file\/d\/([A-Za-z0-9_-]+)(?:\/(?:view|preview|edit))?\/?$/.exec(url.pathname);
    id = match?.[1] ?? (/^\/(?:open|uc|download)\/?$/.test(url.pathname) ? url.searchParams.get('id') : null);
  } else if (/^\/download\/?$/.test(url.pathname)) id = url.searchParams.get('id');
  if (!id || !ID.test(id)) throw new DriveImportError('This is not a valid Google Drive single-file link.');
  const resourceKey = url.searchParams.get('resourcekey') ?? url.searchParams.get('resourceKey') ?? undefined;
  if (resourceKey && !KEY.test(resourceKey)) throw new DriveImportError('The Drive link has an invalid resource key. Copy the sharing link again.');
  return {id, resourceKey};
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
