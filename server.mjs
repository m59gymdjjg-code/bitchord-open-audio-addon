import http from 'node:http';
import { URL } from 'node:url';

const PORT = Number(process.env.PORT || 8080);
const HOST = '0.0.0.0';
const APP_ID = 'org.openai.bitchord.internetarchive';
const APP_NAME = 'Open Audio Archive';
const VERSION = '1.0.0';
const UA = 'BitChord-Open-Audio-Addon/1.0 (metadata search; contact: admin@example.invalid)';
const LICENSE_ALLOWLIST = [
  'creativecommons.org/publicdomain/zero/1.0',
  'creativecommons.org/publicdomain/mark/1.0',
  'creativecommons.org/licenses/by/4.0',
  'creativecommons.org/licenses/by-sa/4.0',
  'creativecommons.org/licenses/by/3.0',
  'creativecommons.org/licenses/by-sa/3.0'
];
const AUDIO_EXTENSIONS = new Set(['mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'aac']);

function isAllowedLicense(value = '') {
  const normalized = String(value).toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
  return LICENSE_ALLOWLIST.some((license) => normalized.includes(license));
}
function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*'
  });
  res.end(body);
}
function decodeTrackId(id) {
  try {
    const raw = Buffer.from(id, 'base64url').toString('utf8');
    const value = JSON.parse(raw);
    if (!value || typeof value.identifier !== 'string' || typeof value.filename !== 'string') return null;
    if (!/^[A-Za-z0-9._-]{1,180}$/.test(value.identifier)) return null;
    if (value.filename.includes('..') || value.filename.startsWith('/') || value.filename.includes('\\')) return null;
    return value;
  } catch { return null; }
}
function encodeTrackId(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
function extension(name = '') {
  const match = String(name).toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] || '';
}
function chooseAudioFile(files, quality = 'HIGH') {
  const usable = (files || []).filter((file) => {
    const ext = extension(file.name);
    return AUDIO_EXTENSIONS.has(ext) && file.source !== 'metadata' && !String(file.name).startsWith('__');
  });
  const rank = quality.toUpperCase() === 'LOSSLESS'
    ? ['flac', 'wav']
    : quality.toUpperCase() === 'LOW'
      ? ['mp3', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'wav']
      : ['mp3', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'wav'];
  usable.sort((a, b) => rank.indexOf(extension(a.name)) - rank.indexOf(extension(b.name)));
  return usable[0] || null;
}
async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Upstream returned HTTP ${response.status}`);
  return response.json();
}
function safeText(value, fallback = '') {
  if (Array.isArray(value)) return value.map(String).join(', ').slice(0, 300);
  return String(value ?? fallback).replace(/<[^>]*>/g, '').slice(0, 300);
}

export function createHandler({ fetchImpl = fetch } = {}) {
  return async function handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method !== 'GET') return json(res, 405, { error: 'GET only' });

    if (url.pathname === '/' || url.pathname === '/manifest.json') {
      return json(res, 200, {
        id: APP_ID,
        name: APP_NAME,
        version: VERSION,
        resources: ['search', 'stream'],
        allowDownloads: 0,
        checkValidLossless: 0,
        settings: []
      });
    }

    if (url.pathname === '/search') {
      const query = (url.searchParams.get('q') || '').trim();
      if (query.length < 2) return json(res, 200, { tracks: [] });
      if (query.length > 120) return json(res, 400, { error: 'Search query is too long' });
      try {
        const escaped = query.replace(/[+\-&|!(){}\[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();
        const searchUrl = new URL('https://archive.org/advancedsearch.php');
        searchUrl.searchParams.set('q', `mediatype:audio AND (${escaped.split(' ').map((word) => `(${`title:${word} OR creator:${word} OR subject:${word}`})`).join(' AND ')})`);
        searchUrl.searchParams.set('fl[]', 'identifier');
        searchUrl.searchParams.append('fl[]', 'title');
        searchUrl.searchParams.append('fl[]', 'creator');
        searchUrl.searchParams.append('fl[]', 'licenseurl');
        searchUrl.searchParams.set('rows', '20');
        searchUrl.searchParams.set('page', '1');
        searchUrl.searchParams.set('output', 'json');
        const result = await fetchJson(fetchImpl, searchUrl);
        const docs = result?.response?.docs || [];
        const tracks = [];
        for (const doc of docs.slice(0, 12)) {
          const identifier = safeText(doc.identifier);
          if (!/^[A-Za-z0-9._-]{1,180}$/.test(identifier)) continue;
          let meta;
          try { meta = await fetchJson(fetchImpl, `https://archive.org/metadata/${encodeURIComponent(identifier)}`); }
          catch { continue; }
          const license = meta?.metadata?.licenseurl || doc.licenseurl || '';
          if (!isAllowedLicense(license)) continue;
          const file = chooseAudioFile(meta?.files, url.searchParams.get('quality') || 'HIGH');
          if (!file) continue;
          const title = safeText(meta?.metadata?.title || doc.title, identifier);
          const artist = safeText(meta?.metadata?.creator || doc.creator, 'Unknown artist');
          const duration = Number(file.length || meta?.metadata?.runtime || 0);
          const format = extension(file.name);
          const artworkURL = `https://archive.org/services/img/${encodeURIComponent(identifier)}`;
          tracks.push({
            id: encodeTrackId({ identifier, filename: file.name, licenseurl: license, format }),
            title,
            artist,
            album: safeText(meta?.metadata?.collection || 'Internet Archive'),
            ...(Number.isFinite(duration) && duration > 0 ? { duration } : {}),
            artworkURL,
            format,
            audioQuality: ['flac', 'wav'].includes(format) ? 'LOSSLESS' : 'HIGH'
          });
        }
        return json(res, 200, { tracks });
      } catch (error) {
        return json(res, 502, { error: 'Internet Archive search is temporarily unavailable', detail: error.message });
      }
    }

    if (url.pathname.startsWith('/stream/')) {
      const id = decodeURIComponent(url.pathname.slice('/stream/'.length));
      const track = decodeTrackId(id);
      if (!track) return json(res, 404, { error: 'Track not found' });
      try {
        const meta = await fetchJson(fetchImpl, `https://archive.org/metadata/${encodeURIComponent(track.identifier)}`);
        const license = meta?.metadata?.licenseurl || '';
        if (!isAllowedLicense(license) || license !== track.licenseurl) return json(res, 404, { error: 'Track is not available under a supported open license' });
        const file = (meta?.files || []).find((item) => item.name === track.filename && AUDIO_EXTENSIONS.has(extension(item.name)));
        if (!file) return json(res, 404, { error: 'Audio file is no longer available' });
        const directUrl = `https://archive.org/download/${encodeURIComponent(track.identifier)}/${track.filename.split('/').map(encodeURIComponent).join('/')}`;
        const format = extension(file.name);
        return json(res, 200, {
          url: directUrl,
          format,
          quality: ['flac', 'wav'].includes(format) ? 'Openly licensed lossless source file' : 'Openly licensed source file',
          codec: format === 'm4a' ? 'aac' : format,
          container: format === 'mp3' ? 'mp3' : format,
          manifest: 'none',
          encrypted: false,
          ...(Number(file.bitrate) > 0 ? { bitrate: Number(file.bitrate) } : {})
        });
      } catch (error) {
        return json(res, 502, { error: 'Could not resolve the audio file', detail: error.message });
      }
    }
    return json(res, 404, { error: 'Not found' });
  };
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const server = http.createServer(createHandler());
  server.listen(PORT, HOST, () => console.log(`BitChord Open Audio Archive listening on ${HOST}:${PORT}`));
}
