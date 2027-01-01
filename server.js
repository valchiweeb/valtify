const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const PORT = Number(process.env.PORT) || 3456;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MUSIC_DIR = path.join(__dirname, 'music');
const DATA_DIR = path.join(__dirname, 'data');
const LIBRARY_FILE = path.join(DATA_DIR, 'library.json');
const { DiscordRpcClient } = require('./discord-rpc');
const discordRpc = new DiscordRpcClient(DATA_DIR);
const { pinyin } = require('pinyin-pro');
const wanakana = require('wanakana');
const Kuroshiro = require('kuroshiro').default || require('kuroshiro');
const KuromojiAnalyzer = require('kuroshiro-analyzer-kuromoji');

let kuroshiroInstance = null;
let kuroshiroInitPromise = null;

async function getKuroshiro() {
  if (kuroshiroInstance) return kuroshiroInstance;
  if (!kuroshiroInitPromise) {
    kuroshiroInitPromise = (async () => {
      const k = new Kuroshiro();
      await k.init(new KuromojiAnalyzer());
      kuroshiroInstance = k;
      return k;
    })().catch((err) => {
      kuroshiroInitPromise = null;
      throw err;
    });
  }
  return kuroshiroInitPromise;
}

// ---- CJK (Korean, Japanese, Mandarin) -> Latin Romanization ----
const HANGUL_INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's',
  'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];
const HANGUL_MEDIALS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa',
  'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
];
const HANGUL_FINALS = [
  '', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'l',
  'l', 'l', 'l', 'l', 'l', 'l', 'm', 'p', 'p', 't',
  't', 'ng', 't', 't', 'k', 't', 'p', 't',
];

function romanizeHangul(str) {
  let out = '';
  for (const ch of str) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = code - 0xac00;
      const ini = Math.floor(idx / 588);
      const med = Math.floor((idx % 588) / 28);
      const fin = idx % 28;
      out += HANGUL_INITIALS[ini] + HANGUL_MEDIALS[med] + HANGUL_FINALS[fin];
    } else {
      out += ch;
    }
  }
  return out;
}

const RE_HANGUL = /[\uAC00-\uD7A3]/;
const RE_KANA = /[\u3040-\u30FF]/;
const RE_HANZI = /[\u4E00-\u9FFF]/;

function hasCjkText(text = '') {
  return RE_HANGUL.test(text) || RE_KANA.test(text) || RE_HANZI.test(text);
}

async function romanizeLyricsBlock(block = '') {
  if (!block) return '';
  const hasJa = RE_KANA.test(block);
  let kuro = null;
  if (hasJa) {
    try {
      kuro = await getKuroshiro();
    } catch {
      kuro = null;
    }
  }

  const lines = String(block).split('\n');
  const out = [];
  for (const text of lines) {
    if (!text) {
      out.push('');
      continue;
    }
    const m = /^((?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\])+)\s*(.*)$/.exec(text);
    const prefix = m ? `${m[1]} ` : '';
    const body = m ? m[2] : text;
    if (!body || !hasCjkText(body)) {
      out.push(text);
      continue;
    }

    let result = body;
    if (RE_HANGUL.test(result)) {
      result = romanizeHangul(result);
    }
    if (hasJa) {
      if (kuro && (RE_KANA.test(result) || RE_HANZI.test(result))) {
        try {
          result = await kuro.convert(result, { to: 'romaji', mode: 'spaced' });
          result = result.replace(/\s+([,.;!?])/g, '$1');
        } catch {
          result = wanakana.toRomaji(result);
        }
      } else if (RE_KANA.test(result)) {
        result = wanakana.toRomaji(result);
      }
      // Fallback for rare/hyōgai Kanji not in kuromoji dictionary (e.g. 赧)
      if (RE_KANA.test(result)) {
        result = wanakana.toRomaji(result);
      }
      if (RE_HANZI.test(result)) {
        result = pinyin(result, { toneType: 'none', nonZh: 'consecutive' });
      }
    } else if (RE_HANZI.test(result)) {
      result = pinyin(result, { toneType: 'symbol', nonZh: 'consecutive' });
    }
    if (RE_HANGUL.test(result)) {
      result = romanizeHangul(result);
    }
    out.push(prefix + result.replace(/\s{2,}/g, ' ').trim());
  }
  return out.join('\n');
}

const AUDIUS_API = 'https://api.audius.co/v1';
const APP_NAME = 'ValMusic';

// ---- YouTube Music API (metadata only; playback uses official YouTube IFrame API) ----
let ytmClient = null;
let ytmInitPromise = null;

async function getYTMusic() {
  if (ytmClient) return ytmClient;
  if (!ytmInitPromise) {
    ytmInitPromise = (async () => {
      const mod = await import('ytmusic-api');
      const YTMusic = mod.default || mod;
      const client = new YTMusic();
      await client.initialize();
      ytmClient = client;
      return client;
    })().catch((err) => {
      ytmInitPromise = null;
      throw err;
    });
  }
  return ytmInitPromise;
}

function pickBestThumb(thumbs) {
  if (!Array.isArray(thumbs) || !thumbs.length) return '';
  let url = thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || '';
  // Downscale w1200-h1200 to crisp w480-h480 to load faster and avoid CDN 429 limits
  url = url.replace(/=w\d+-h\d+[^&]*/i, '=w480-h480-l90-rj');
  return url;
}

function normalizeYtmTrack(item) {
  if (!item?.videoId) return null;
  const artistName =
    item.artist?.name ||
    (Array.isArray(item.artists) ? item.artists.map((a) => a.name).filter(Boolean).join(', ') : '') ||
    'Unknown Artist';
  const artistId =
    item.artist?.artistId ||
    (Array.isArray(item.artists) ? item.artists[0]?.artistId : '') ||
    '';
  const albumId = item.album?.albumId || '';
  const art = pickBestThumb(item.thumbnails);
  return {
    id: `ytm:${item.videoId}`,
    rawId: item.videoId,
    videoId: item.videoId,
    source: 'ytm',
    type: item.type || 'SONG',
    title: item.name || item.title || 'Untitled',
    artist: artistName,
    artistId,
    album: item.album?.name || '',
    albumId,
    duration: Number(item.duration) || 0,
    artwork: art,
    artworkLg: art,
    quality: 'YT Music',
    streamUrl: `/api/stream/ytm/${encodeURIComponent(item.videoId)}`,
  };
}

function extractPlaylistId(input = '') {
  const s = String(input).trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const list = u.searchParams.get('list');
    if (list) return list;
  } catch {
    // not a URL, treat as raw ID
  }
  return s.replace(/[^a-zA-Z0-9_-]/g, '');
}

async function resolveChannelId(input = '') {
  const raw = String(input).trim();
  if (!raw) return '';
  // Direct UC... channel ID
  if (/^UC[a-zA-Z0-9_-]{20,}$/.test(raw)) return raw;

  // Try parsing as URL
  let handleOrUrl = raw;
  try {
    const u = new URL(raw);
    const chMatch = u.pathname.match(/\/channel\/(UC[a-zA-Z0-9_-]{20,})/);
    if (chMatch) return chMatch[1];
    handleOrUrl = `https://www.youtube.com${u.pathname}`;
  } catch {
    if (raw.startsWith('@')) {
      handleOrUrl = `https://www.youtube.com/${raw}`;
    } else if (/^[a-zA-Z0-9._-]+$/.test(raw)) {
      handleOrUrl = `https://www.youtube.com/@${raw}`;
    }
  }

  // Fetch public channel page to resolve UC... channel ID
  const res = await fetch(handleOrUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Profil tidak ditemukan (HTTP ${res.status})`);
  const html = await res.text();
  const patterns = [
    /"externalId":"(UC[a-zA-Z0-9_-]{20,})"/,
    /itemprop="identifier" content="(UC[a-zA-Z0-9_-]{20,})"/,
    /"browseId":"(UC[a-zA-Z0-9_-]{20,})"/,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return m[1];
  }
  throw new Error('Tidak dapat menemukan Channel ID dari URL/handle tersebut.');
}

function collectPlaylistsFromNode(node, map) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectPlaylistsFromNode(item, map);
    return;
  }
  // musicTwoRowItemRenderer (YouTube Music playlist card)
  const twoRow = node.musicTwoRowItemRenderer;
  if (twoRow) {
    const browseId = twoRow.navigationEndpoint?.browseEndpoint?.browseId || '';
    const watchPl = twoRow.navigationEndpoint?.watchPlaylistEndpoint?.playlistId || '';
    const playlistId =
      watchPl ||
      (browseId.startsWith('VL') ? browseId.slice(2) : '') ||
      (browseId.startsWith('PL') || browseId.startsWith('RDCLAK') || browseId.startsWith('OLAK') ? browseId : '');
    if (playlistId && !map.has(playlistId)) {
      const title = (twoRow.title?.runs || []).map((r) => r.text).join('') || 'Playlist';
      const subtitle = (twoRow.subtitle?.runs || []).map((r) => r.text).join('') || '';
      const thumbs = twoRow.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      map.set(playlistId, {
        playlistId,
        title,
        subtitle,
        artwork: pickBestThumb(thumbs),
      });
    }
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') collectPlaylistsFromNode(val, map);
  }
}

const AUDIO_MIME = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg; codecs=opus',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

fs.mkdirSync(MUSIC_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---- Library Persistence ----
function defaultLibrary() {
  return {
    favorites: [],
    playlists: [
      { id: 'pl-chill', name: 'Chill Stream', tracks: [] },
      { id: 'pl-hype', name: 'Gaming Hype', tracks: [] },
    ],
    history: [],
    overlay: {
      theme: 'glass',
      accent: '#ff3b5c',
      position: 'bottom-left',
      showVisualizer: true,
      showProgress: true,
      showQuality: true,
      showLyricsInOverlay: true,
      hideWhenPaused: false,
      scale: 1,
      lyricsPosition: 'bottom',
      lyricsAlign: 'center',
      lyricsFontSize: 30,
      lyricsWidth: 860,
      lyricsBgOpacity: 0.56,
      lyricsShowContext: true,
      lyricsShowTag: true,
      lyricsGlow: true,
      lyricsAutoFit: true,
    },
  };
}

function loadLibrary() {
  try {
    if (!fs.existsSync(LIBRARY_FILE)) {
      const init = defaultLibrary();
      fs.writeFileSync(LIBRARY_FILE, JSON.stringify(init, null, 2));
      return init;
    }
    const parsed = JSON.parse(fs.readFileSync(LIBRARY_FILE, 'utf8'));
    return {
      ...defaultLibrary(),
      ...parsed,
      overlay: { ...defaultLibrary().overlay, ...(parsed.overlay || {}) },
    };
  } catch {
    return defaultLibrary();
  }
}

function saveLibrary() {
  try {
    fs.writeFileSync(LIBRARY_FILE, JSON.stringify(library, null, 2));
  } catch (err) {
    console.error('Failed to save library:', err.message);
  }
}

const library = loadLibrary();

// ---- Live Playback State (Synced to OBS Overlay via SSE) ----
let playbackState = {
  track: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.85,
  updatedAt: Date.now(),
  overlay: library.overlay,
};

const sseClients = new Set();

function broadcastState(eventName = 'state', payload = playbackState) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

// ---- Simple TTL Cache for Audius ----
const apiCache = new Map();
function getCached(key) {
  const entry = apiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.exp) {
    apiCache.delete(key);
    return null;
  }
  return entry.value;
}
function setCached(key, value, ttlMs = 120_000) {
  apiCache.set(key, { value, exp: Date.now() + ttlMs });
}

function normalizeAudiusTrack(t) {
  const art =
    t.artwork?.['480x480'] ||
    t.artwork?.['1000x1000'] ||
    t.artwork?.['150x150'] ||
    '';
  const artLg =
    t.artwork?.['1000x1000'] ||
    t.artwork?.['480x480'] ||
    t.artwork?.['150x150'] ||
    '';
  return {
    id: `audius:${t.id}`,
    rawId: t.id,
    source: 'audius',
    title: t.title || 'Untitled',
    artist: t.user?.name || t.user?.handle || 'Unknown Artist',
    genre: t.genre || '',
    duration: Number(t.duration) || 0,
    playCount: Number(t.play_count) || 0,
    artwork: art,
    artworkLg: artLg,
    quality: '320kbps HQ',
    streamUrl: `/api/stream/audius/${encodeURIComponent(t.id)}`,
  };
}

async function fetchAudiusJson(endpoint) {
  const cached = getCached(endpoint);
  if (cached) return cached;
  const sep = endpoint.includes('?') ? '&' : '?';
  const url = `${AUDIUS_API}${endpoint}${sep}app_name=${APP_NAME}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Audius API HTTP ${res.status}`);
  const json = await res.json();
  setCached(endpoint, json, 120_000);
  return json;
}

// ---- Local Music Scanner ----
let localTracksCache = [];

function parseTrackFilename(filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext).replace(/_/g, ' ').trim();
  const dashIdx = base.indexOf(' - ');
  if (dashIdx > 0) {
    return {
      artist: base.slice(0, dashIdx).trim(),
      title: base.slice(dashIdx + 3).trim(),
    };
  }
  return { artist: 'Local File', title: base };
}

function scanLocalTracks() {
  const results = [];
  if (!fs.existsSync(MUSIC_DIR)) return results;

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (!AUDIO_MIME[ext]) continue;
      const stat = fs.statSync(fullPath);
      const rel = path.relative(MUSIC_DIR, fullPath).replace(/\\/g, '/');
      const id = 'local:' + crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12);
      const { artist, title } = parseTrackFilename(entry.name);
      const isLossless = ext === '.flac' || ext === '.wav';
      results.push({
        id,
        rawId: rel,
        source: 'local',
        title,
        artist,
        genre: 'Local',
        duration: 0,
        playCount: 0,
        size: stat.size,
        artwork: '',
        artworkLg: '',
        quality: isLossless ? `Lossless ${ext.slice(1).toUpperCase()}` : `${ext.slice(1).toUpperCase()} Local`,
        streamUrl: `/api/stream/local/${encodeURIComponent(rel)}`,
        filePath: fullPath,
      });
    }
  }

  walk(MUSIC_DIR);
  results.sort((a, b) => a.title.localeCompare(b.title));
  localTracksCache = results;
  return results;
}

scanLocalTracks();

// ---- HTTP Helpers ----
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let filePath;
  if (pathname === '/' || pathname === '/index.html') {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  } else if (pathname === '/overlay' || pathname === '/overlay.html') {
    filePath = path.join(PUBLIC_DIR, 'overlay.html');
  } else if (pathname === '/lyrics' || pathname === '/lyrics.html') {
    filePath = path.join(PUBLIC_DIR, 'lyrics.html');
  } else {
    const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
    filePath = path.join(PUBLIC_DIR, safeRel);
  }

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function streamLocalFile(req, res, encodedRel) {
  const rel = decodeURIComponent(encodedRel);
  const fullPath = path.resolve(MUSIC_DIR, rel);
  if (!fullPath.startsWith(path.resolve(MUSIC_DIR))) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(fullPath)) {
    res.writeHead(404);
    return res.end('Track not found');
  }

  const stat = fs.statSync(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  const mime = AUDIO_MIME[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end();
    }
    const start = parseInt(match[1], 10);
    const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': mime,
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
    });
    fs.createReadStream(fullPath).pipe(res);
  }
}

// ---- yt-dlp direct audio streaming ----
const YTDLP_BIN = process.env.YTDLP_PATH || 'yt-dlp';
const YTDLP_COOKIES = (process.env.YTDLP_COOKIES || '').trim() || path.join(DATA_DIR, 'cookies.txt');
const YTM_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const YTM_QUALITY_FORMATS = {
  low: 'bestaudio[abr<=70][ext=m4a]/bestaudio[abr<=70]/worstaudio',
  medium: 'bestaudio[ext=m4a][abr<=140]/bestaudio[ext=m4a]/bestaudio[abr<=140]/bestaudio',
  // Prefer high-bitrate M4A/AAC for rock-solid WebView2 seeking & playback (avoids WebM DASH decode errors)
  high: 'bestaudio[ext=m4a][abr>140]/bestaudio[ext=m4a]/bestaudio[abr>140]/bestaudio',
};
const ytmStreamCache = new Map();
const ytmStreamInFlight = new Map();

function normalizeYtmQuality(q) {
  const key = String(q || '').toLowerCase();
  if (key === 'low' || key === 'medium' || key === 'high') return key;
  return 'high';
}

function getYtmMime(ext, mimeType) {
  if (mimeType && mimeType.startsWith('audio/')) return mimeType;
  switch (String(ext || '').toLowerCase()) {
    case 'm4a':
    case 'mp4':
      return 'audio/mp4';
    case 'webm':
      return 'audio/webm';
    case 'opus':
      return 'audio/ogg; codecs=opus';
    case 'ogg':
      return 'audio/ogg';
    case 'mp3':
      return 'audio/mpeg';
    default:
      return 'audio/mp4';
  }
}

function parseUrlExpiryMs(rawUrl) {
  try {
    const exp = Number(new URL(rawUrl).searchParams.get('expire'));
    if (Number.isFinite(exp) && exp > 0) {
      return exp * 1000 - 120_000;
    }
  } catch {
    // ignore malformed URL
  }
  return Date.now() + 45 * 60_000;
}

function extractYtmAudioInfo(videoId, quality = 'high', forceRefresh = false) {
  if (!YTM_VIDEO_ID_RE.test(videoId)) {
    return Promise.reject(new Error('Invalid videoId'));
  }

  const q = normalizeYtmQuality(quality);
  const cacheKey = `${videoId}:${q}`;

  if (!forceRefresh) {
    const cached = ytmStreamCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return Promise.resolve(cached);
    }
  } else {
    ytmStreamCache.delete(cacheKey);
  }

  if (ytmStreamInFlight.has(cacheKey)) {
    return ytmStreamInFlight.get(cacheKey);
  }

  const runYtDlp = (useCookies) =>
    new Promise((resolve, reject) => {
      const args = [
        '-f', YTM_QUALITY_FORMATS[q],
        '--no-playlist',
        '--no-warnings',
        '-j',
      ];
      if (useCookies && YTDLP_COOKIES && fs.existsSync(YTDLP_COOKIES)) {
        args.push('--cookies', YTDLP_COOKIES);
      }
      args.push('--', `https://music.youtube.com/watch?v=${videoId}`);
      execFile(
        YTDLP_BIN,
        args,
        { timeout: 30_000, maxBuffer: 5 * 1024 * 1024, windowsHide: true },
        (err, stdout, stderr) => {
          if (err) {
            const detail = String(stderr || err.message || '').trim().split('\n').pop();
            return reject(new Error(detail || 'yt-dlp failed'));
          }
          try {
            const line = String(stdout || '').trim().split('\n').find(Boolean);
            const data = JSON.parse(line);
            if (!data?.url) return reject(new Error('No audio stream URL returned'));
            resolve(data);
          } catch (parseErr) {
            reject(new Error(`Failed to parse yt-dlp output: ${parseErr.message}`));
          }
        }
      );
    });

  const job = (async () => {
    let data;
    try {
      // Try without cookies first (avoids SABR/PO-token restrictions on normal tracks)
      data = await runYtDlp(false);
    } catch (firstErr) {
      const canUseCookies = Boolean(YTDLP_COOKIES && fs.existsSync(YTDLP_COOKIES));
      const msg = String(firstErr?.message || '');
      if (canUseCookies && /sign in|not a bot|login|age|private|cookies/i.test(msg)) {
        console.log(`  YT Cookies  : Using cookies for ${videoId}`);
        data = await runYtDlp(true);
      } else {
        throw firstErr;
      }
    }
    const info = {
      url: data.url,
      mime: getYtmMime(data.ext, data.mime_type),
      abr: Number(data.abr) || 0,
      quality: q,
      headers: data.http_headers && typeof data.http_headers === 'object' ? data.http_headers : {},
      expiresAt: parseUrlExpiryMs(data.url),
    };
    ytmStreamCache.set(cacheKey, info);
    // Prevent unbounded cache growth
    if (ytmStreamCache.size > 200) {
      const oldestKey = ytmStreamCache.keys().next().value;
      if (oldestKey) ytmStreamCache.delete(oldestKey);
    }
    return info;
  })().finally(() => {
    ytmStreamInFlight.delete(cacheKey);
  });

  ytmStreamInFlight.set(cacheKey, job);
  return job;
}

function sanitizeUpstreamHeaders(raw = {}) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const lk = k.toLowerCase();
    if (lk === 'accept-encoding' || lk === 'range' || lk === 'host' || lk === 'connection' || lk === 'content-length') {
      continue;
    }
    if (v != null && String(v).trim() !== '') out[k] = String(v);
  }
  return out;
}

async function fetchYtmUpstream(videoId, quality, rangeHeader, forceRefresh = false) {
  const info = await extractYtmAudioInfo(videoId, quality, forceRefresh);
  const headers = sanitizeUpstreamHeaders(info.headers);
  if (rangeHeader) headers.Range = rangeHeader;
  const upstream = await fetch(info.url, {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(25_000),
  });
  return { upstream, info };
}

async function streamYtmChunked(videoId, quality, { onStart, onChunk, isAborted }) {
  const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB bounded Range chunks bypass YouTube single-GET throttling
  let info = await extractYtmAudioInfo(videoId, quality, false);
  let pos = 0;
  let total = 0;
  let started = false;

  while (!isAborted()) {
    const end = total > 0 ? Math.min(pos + CHUNK_SIZE - 1, total - 1) : pos + CHUNK_SIZE - 1;
    let resp = null;
    let lastErr = null;

    for (let attempt = 0; attempt < 3 && !isAborted(); attempt++) {
      try {
        const headers = sanitizeUpstreamHeaders(info.headers);
        headers.Range = `bytes=${pos}-${end}`;
        const r = await fetch(info.url, {
          headers,
          redirect: 'follow',
          signal: AbortSignal.timeout(25_000),
        });
        if (r.status === 403 || r.status === 410) {
          info = await extractYtmAudioInfo(videoId, quality, true);
          continue;
        }
        if (!r.ok && r.status !== 206) {
          throw new Error(`HTTP ${r.status}`);
        }
        resp = r;
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }

    if (isAborted()) return;
    if (!resp) {
      if (!started && quality !== 'medium') {
        return streamYtmChunked(videoId, 'medium', { onStart, onChunk, isAborted });
      }
      throw lastErr || new Error('Chunk download failed');
    }

    const cr = resp.headers.get('content-range') || '';
    const m = cr.match(/\/(\d+)$/);
    if (m) total = Number(m[1]) || 0;
    else if (!total) {
      const cl = Number(resp.headers.get('content-length')) || 0;
      if (resp.status === 200 && cl > 0) total = cl;
    }

    if (!started) {
      started = true;
      onStart?.({ info, total });
    }

    let gotBytes = 0;
    const reader = resp.body.getReader();
    try {
      while (!isAborted()) {
        const { done, value } = await reader.read();
        if (done) break;
        gotBytes += value.byteLength;
        await onChunk(value);
      }
    } finally {
      reader.cancel().catch(() => {});
    }

    if (gotBytes === 0) break;
    pos += gotBytes;
    if (total > 0 && pos >= total) break;
    if (resp.status === 200 && total === 0) break;
  }
}

async function proxyYtmStream(req, res, videoId, qualityParam = 'high') {
  if (!YTM_VIDEO_ID_RE.test(videoId)) {
    res.writeHead(400);
    return res.end('Invalid video ID');
  }
  const quality = normalizeYtmQuality(qualityParam);
  try {
    let result;
    try {
      result = await fetchYtmUpstream(videoId, quality, req.headers.range, false);
      if (result.upstream.status === 403 || result.upstream.status === 410 || result.upstream.status === 416) {
        result = await fetchYtmUpstream(videoId, quality, req.headers.range, true);
      }
    } catch (firstErr) {
      if (quality !== 'medium') {
        result = await fetchYtmUpstream(videoId, 'medium', req.headers.range, false);
      } else {
        throw firstErr;
      }
    }

    let { upstream, info } = result;
    if (!upstream.ok && upstream.status !== 206 && quality !== 'medium') {
      ({ upstream, info } = await fetchYtmUpstream(videoId, 'medium', req.headers.range, true));
    }

    if (!upstream.ok && upstream.status !== 206) {
      res.writeHead(upstream.status);
      return res.end('Upstream YouTube stream error');
    }

    const upstreamType = upstream.headers.get('content-type') || '';
    const contentType = upstreamType && upstreamType.startsWith('audio/') ? upstreamType : info.mime;
    const resHeaders = {
      'Content-Type': contentType,
      'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
      'Cache-Control': 'no-store',
      'X-Audio-Quality': info.quality,
      'X-Audio-Bitrate': info.abr ? String(Math.round(info.abr)) : '',
    };
    const cl = upstream.headers.get('content-length');
    const cr = upstream.headers.get('content-range');
    if (cl) resHeaders['Content-Length'] = cl;
    if (cr) resHeaders['Content-Range'] = cr;

    res.writeHead(upstream.status, resHeaders);
    if (!upstream.body) return res.end();

    const reader = upstream.body.getReader();
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
      reader.cancel().catch(() => {});
    });

    try {
      while (!clientClosed) {
        const { done, value } = await reader.read();
        if (done || clientClosed) break;
        if (!res.writableEnded && !res.destroyed) {
          res.write(value);
        } else {
          break;
        }
      }
    } catch {
      // Ignore abort/reset when client switches track or quality mid-stream
    } finally {
      reader.cancel().catch(() => {});
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  } catch (err) {
    console.warn(`yt-dlp stream error (${videoId}):`, err.message);
    if (!res.headersSent) {
      res.writeHead(502);
      res.end('Stream unavailable');
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

async function proxyAudiusStream(req, res, trackId) {
  const upstreamUrl = `${AUDIUS_API}/tracks/${encodeURIComponent(trackId)}/stream?app_name=${APP_NAME}`;
  try {
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(upstreamUrl, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });

    if (!upstream.ok && upstream.status !== 206) {
      res.writeHead(upstream.status);
      return res.end('Upstream stream error');
    }

    const resHeaders = {
      'Content-Type': upstream.headers.get('content-type') || 'audio/mpeg',
      'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
      'Cache-Control': 'no-store',
    };
    const cl = upstream.headers.get('content-length');
    const cr = upstream.headers.get('content-range');
    if (cl) resHeaders['Content-Length'] = cl;
    if (cr) resHeaders['Content-Range'] = cr;

    res.writeHead(upstream.status, resHeaders);
    if (!upstream.body) return res.end();

    const reader = upstream.body.getReader();
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
      reader.cancel().catch(() => {});
    });

    try {
      while (!clientClosed) {
        const { done, value } = await reader.read();
        if (done || clientClosed) break;
        if (!res.writableEnded && !res.destroyed) {
          res.write(value);
        } else {
          break;
        }
      }
    } catch {
      // Ignore abort/reset when client switches track or quality mid-stream
    } finally {
      reader.cancel().catch(() => {});
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(502);
      res.end('Stream unavailable');
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

// ---- Router ----
const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // CORS for local OBS / dev ease
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    // SSE stream for real-time overlay sync
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(playbackState)}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // Current playback state
    if (pathname === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, playbackState);
    }

    if (pathname === '/api/state' && req.method === 'POST') {
      const body = await readJsonBody(req);
      playbackState = {
        ...playbackState,
        ...(body.track !== undefined ? { track: body.track } : {}),
        ...(body.isPlaying !== undefined ? { isPlaying: Boolean(body.isPlaying) } : {}),
        ...(body.currentTime !== undefined ? { currentTime: Number(body.currentTime) || 0 } : {}),
        ...(body.duration !== undefined ? { duration: Number(body.duration) || 0 } : {}),
        ...(body.volume !== undefined ? { volume: Number(body.volume) } : {}),
        ...(body.lyrics !== undefined ? { lyrics: body.lyrics } : {}),
        ...(body.eqSource !== undefined ? { eqSource: body.eqSource } : {}),
        updatedAt: Date.now(),
        overlay: library.overlay,
      };
      broadcastState('state', playbackState);
      discordRpc.updateFromPlayback(playbackState);
      return sendJson(res, 200, { ok: true });
    }

    // Fast real-time equalizer spectrum broadcast (separate SSE event)
    if (pathname === '/api/eq' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (Array.isArray(body.bars)) {
        broadcastState('eq', { bars: body.bars.slice(0, 24), ts: Date.now() });
      }
      return sendJson(res, 200, { ok: true });
    }

    // Overlay settings
    if (pathname === '/api/overlay' && req.method === 'GET') {
      return sendJson(res, 200, library.overlay);
    }

    if (pathname === '/api/overlay' && req.method === 'POST') {
      const body = await readJsonBody(req);
      library.overlay = { ...library.overlay, ...body };
      playbackState.overlay = library.overlay;
      saveLibrary();
      broadcastState('state', playbackState);
      return sendJson(res, 200, library.overlay);
    }

    // Discord Rich Presence settings
    if (pathname === '/api/discord' && req.method === 'GET') {
      return sendJson(res, 200, discordRpc.getStatus());
    }

    if (pathname === '/api/discord' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const status = discordRpc.updateConfig(body, playbackState);
      return sendJson(res, 200, status);
    }

    // Library (favorites, playlists, history)
    if (pathname === '/api/library' && req.method === 'GET') {
      return sendJson(res, 200, {
        favorites: library.favorites,
        playlists: library.playlists,
        history: library.history.slice(0, 30),
        overlay: library.overlay,
      });
    }

    if (pathname === '/api/library/favorite' && req.method === 'POST') {
      const { track } = await readJsonBody(req);
      if (!track?.id) return sendJson(res, 400, { error: 'Track missing' });
      const idx = library.favorites.findIndex((t) => t.id === track.id);
      let favorited = false;
      if (idx >= 0) {
        library.favorites.splice(idx, 1);
      } else {
        library.favorites.unshift(track);
        favorited = true;
      }
      saveLibrary();
      return sendJson(res, 200, { favorited, favorites: library.favorites });
    }

    if (pathname === '/api/library/history' && req.method === 'POST') {
      const { track } = await readJsonBody(req);
      if (!track?.id) return sendJson(res, 400, { error: 'Track missing' });
      const prev = library.history.find((t) => t.id === track.id);
      const entry = {
        ...track,
        playCount: (Number(prev?.playCount) || (prev ? 1 : 0)) + 1,
        lastPlayedAt: Date.now(),
      };
      library.history = [entry, ...library.history.filter((t) => t.id !== track.id)].slice(0, 100);
      saveLibrary();
      return sendJson(res, 200, { ok: true, playCount: entry.playCount });
    }

    if (pathname === '/api/playlists' && req.method === 'POST') {
      const { name } = await readJsonBody(req);
      if (!name?.trim()) return sendJson(res, 400, { error: 'Name required' });
      const pl = { id: `pl-${Date.now()}`, name: name.trim(), tracks: [] };
      library.playlists.push(pl);
      saveLibrary();
      return sendJson(res, 200, { playlist: pl, playlists: library.playlists });
    }

    if (pathname.startsWith('/api/playlists/') && req.method === 'DELETE') {
      const plId = decodeURIComponent(pathname.slice('/api/playlists/'.length));
      library.playlists = library.playlists.filter((p) => p.id !== plId);
      saveLibrary();
      return sendJson(res, 200, { playlists: library.playlists });
    }

    if (pathname.match(/^\/api\/playlists\/[^/]+$/) && req.method === 'PUT') {
      const plId = decodeURIComponent(pathname.slice('/api/playlists/'.length));
      const { name } = await readJsonBody(req);
      const pl = library.playlists.find((p) => p.id === plId);
      if (!pl) return sendJson(res, 404, { error: 'Playlist not found' });
      if (!name?.trim()) return sendJson(res, 400, { error: 'Name required' });
      pl.name = name.trim();
      saveLibrary();
      return sendJson(res, 200, { playlist: pl, playlists: library.playlists });
    }

    if (pathname.match(/^\/api\/playlists\/[^/]+\/tracks$/) && req.method === 'POST') {
      const plId = decodeURIComponent(pathname.split('/')[3]);
      const { track } = await readJsonBody(req);
      const pl = library.playlists.find((p) => p.id === plId);
      if (!pl) return sendJson(res, 404, { error: 'Playlist not found' });
      if (!pl.tracks.some((t) => t.id === track.id)) {
        pl.tracks.push(track);
        saveLibrary();
      }
      return sendJson(res, 200, { playlist: pl, playlists: library.playlists });
    }

    if (pathname.match(/^\/api\/playlists\/[^/]+\/tracks\/[^/]+$/) && req.method === 'DELETE') {
      const parts = pathname.split('/');
      const plId = decodeURIComponent(parts[3]);
      const trackId = decodeURIComponent(parts[5]);
      const pl = library.playlists.find((p) => p.id === plId);
      if (!pl) return sendJson(res, 404, { error: 'Playlist not found' });
      pl.tracks = pl.tracks.filter((t) => t.id !== trackId);
      saveLibrary();
      return sendJson(res, 200, { playlist: pl, playlists: library.playlists });
    }

    // ---- Personalized Home Feed (adapts to history & favorites) ----
    if (pathname === '/api/ytm/personalized' && req.method === 'GET') {
      const history = library.history || [];
      const favorites = library.favorites || [];

      if (!history.length && !favorites.length) {
        return sendJson(res, 200, {
          adapted: false,
          topArtists: [],
          topGenres: [],
          sections: [],
        });
      }

      // Balanced taste profile: long-term frequency + favorites + gentle recency
      // Playing one new song/genre nudges the mix instead of hijacking it.
      const artistScores = new Map();
      const genreScores = new Map();
      const trackScores = new Map(); // videoId -> { track, score, artist }

      const getPrimaryArtist = (t) => String(t?.artist || '').split(',')[0].trim();

      const addTasteScore = (t, weight) => {
        if (!t) return;
        const primaryArtist = getPrimaryArtist(t);
        if (primaryArtist && primaryArtist !== 'Unknown Artist' && primaryArtist !== 'Local File') {
          artistScores.set(primaryArtist, (artistScores.get(primaryArtist) || 0) + weight);
        }
        const g = String(t.genre || '').trim();
        if (g && g !== 'Local') {
          genreScores.set(g, (genreScores.get(g) || 0) + weight);
        }
        if (t.videoId) {
          const prev = trackScores.get(t.videoId);
          trackScores.set(t.videoId, {
            track: prev?.track || t,
            artist: primaryArtist,
            score: (prev?.score || 0) + weight,
          });
        }
      };

      // Frequency dominates (capped at 30 plays); recency is capped at +10
      history.slice(0, 80).forEach((t, i) => {
        const plays = Math.min(30, Math.max(1, Number(t.playCount) || 1));
        const recencyBonus = Math.max(0, 10 - Math.floor(i / 4));
        const weight = plays * 4 + recencyBonus;
        addTasteScore(t, weight);
      });
      // Favorites act as strong long-term taste anchors
      favorites.slice(0, 40).forEach((t) => addTasteScore(t, 18));

      const topArtists = [...artistScores.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([name]) => name);

      const topGenres = [...genreScores.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]) => name);

      // Pick diverse core seeds (highest affinity, distinct artists) + optional gentle recent seed
      const rankedTracks = [...trackScores.values()].sort((a, b) => b.score - a.score);
      const mixSeeds = [];
      const seenSeedIds = new Set();
      const seenSeedArtists = new Set();

      for (const entry of rankedTracks) {
        if (mixSeeds.length >= 2) break;
        const aKey = entry.artist.toLowerCase();
        if (seenSeedIds.has(entry.track.videoId)) continue;
        if (aKey && seenSeedArtists.has(aKey) && rankedTracks.length > 2) continue;
        seenSeedIds.add(entry.track.videoId);
        if (aKey) seenSeedArtists.add(aKey);
        mixSeeds.push({ track: entry.track, share: mixSeeds.length === 0 ? 6 : 5 });
      }
      // Backfill if only one artist exists in history
      for (const entry of rankedTracks) {
        if (mixSeeds.length >= 2) break;
        if (seenSeedIds.has(entry.track.videoId)) continue;
        seenSeedIds.add(entry.track.videoId);
        mixSeeds.push({ track: entry.track, share: 5 });
      }
      // Blend ~20-25% fresh exploration from most recent YTM track (if different)
      const recentYtm = history.find((t) => t?.videoId && !seenSeedIds.has(t.videoId));
      if (recentYtm) {
        mixSeeds.push({ track: recentYtm, share: 3 });
      }

      const seedKey = mixSeeds.map((s) => s.track.videoId).join(',');
      const cacheKey = `ytm:pers:${topArtists.slice(0, 3).join('|')}:${seedKey}`;
      const cached = getCached(cacheKey);
      if (cached) {
        return sendJson(res, 200, {
          ...cached,
          recent: history.slice(0, 12),
        });
      }

      const sections = [];
      const ytm = await getYTMusic().catch(() => null);

      if (ytm) {
        // 1. Blended Supermix (round-robin across core taste seeds + small recent flavor)
        if (mixSeeds.length) {
          const settled = await Promise.allSettled(
            mixSeeds.map((s) => ytm.getUpNexts(s.track.videoId))
          );
          const buckets = settled.map((resItem, idx) => {
            if (resItem.status !== 'fulfilled') return [];
            return (resItem.value || [])
              .map(normalizeYtmTrack)
              .filter(Boolean)
              .slice(0, mixSeeds[idx].share + 4);
          });

          const blended = [];
          const seenTrackIds = new Set();
          const quotas = mixSeeds.map((s) => s.share);
          const targetTotal = 14;
          let added = true;
          while (blended.length < targetTotal && added) {
            added = false;
            for (let b = 0; b < buckets.length && blended.length < targetTotal; b++) {
              if (quotas[b] <= 0) continue;
              while (buckets[b].length) {
                const candidate = buckets[b].shift();
                if (!candidate?.videoId || seenTrackIds.has(candidate.videoId)) continue;
                seenTrackIds.add(candidate.videoId);
                blended.push(candidate);
                quotas[b]--;
                added = true;
                break;
              }
            }
          }

          if (blended.length) {
            const labelArtists = topArtists.slice(0, 2).join(', ');
            sections.push({
              title: labelArtists
                ? `Mix untuk Anda · ${labelArtists} & lainnya`
                : `Mix untuk Anda · Campuran Selera`,
              reason: 'Mix Seimbang',
              items: blended,
            });
          }
        }

        // 2. Long-term top artists (frequency + favorites weighted, not single recent click)
        for (const artist of topArtists.slice(0, 2)) {
          try {
            const songs = await ytm.searchSongs(artist);
            const items = (songs || []).map(normalizeYtmTrack).filter(Boolean).slice(0, 12);
            if (items.length) {
              sections.push({
                title: `Karena Anda sering memutar ${artist}`,
                reason: 'Adaptasi Selera',
                items,
              });
            }
          } catch {
            // ignore
          }
        }
      }

      const payload = {
        adapted: true,
        topArtists,
        topGenres,
        sections,
      };
      setCached(cacheKey, payload, 120_000);
      return sendJson(res, 200, {
        ...payload,
        recent: history.slice(0, 12),
      });
    }

    // ---- YouTube Music Metadata Endpoints ----
    if (pathname === '/api/ytm/home' && req.method === 'GET') {
      const cacheKey = 'ytm:home';
      const cached = getCached(cacheKey);
      if (cached) return sendJson(res, 200, cached);

      const ytm = await getYTMusic();
      const rawSections = await ytm.getHomeSections();
      const sections = (rawSections || [])
        .map((sec) => {
          const items = (sec.contents || [])
            .map((c) => {
              if (c.videoId) return normalizeYtmTrack(c);
              if (c.playlistId) {
                return {
                  id: `ytmpl:${c.playlistId}`,
                  playlistId: c.playlistId,
                  source: 'ytm-playlist',
                  title: c.name || c.title || 'Playlist',
                  artist: c.artist?.name || 'YouTube Music',
                  artwork: pickBestThumb(c.thumbnails),
                };
              }
              return null;
            })
            .filter(Boolean);
          return { title: sec.title || 'Rekomendasi', items };
        })
        .filter((s) => s.items.length > 0);

      const payload = { sections };
      setCached(cacheKey, payload, 300_000);
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/ytm/search' && req.method === 'GET') {
      const query = (parsedUrl.searchParams.get('q') || '').trim();
      const type = parsedUrl.searchParams.get('type') || 'songs';
      if (!query) return sendJson(res, 200, { tracks: [], playlists: [] });

      const cacheKey = `ytm:search:${type}:${query.toLowerCase()}`;
      const cached = getCached(cacheKey);
      if (cached) return sendJson(res, 200, cached);

      const ytm = await getYTMusic();
      const trackPromise = (async () => {
        if (type === 'videos') return ytm.searchVideos(query);
        if (type === 'all') {
          const [songs, videos] = await Promise.all([
            ytm.searchSongs(query),
            ytm.searchVideos(query),
          ]);
          return [...(songs || []).slice(0, 15), ...(videos || []).slice(0, 10)];
        }
        return ytm.searchSongs(query);
      })();

      const [trackRes, plRes] = await Promise.allSettled([
        trackPromise,
        ytm.searchPlaylists(query),
      ]);

      const tracks = trackRes.status === 'fulfilled'
        ? (trackRes.value || []).map(normalizeYtmTrack).filter(Boolean)
        : [];
      const playlists = plRes.status === 'fulfilled'
        ? (plRes.value || [])
            .filter((p) => p?.playlistId)
            .slice(0, 10)
            .map((p) => ({
              playlistId: p.playlistId,
              name: p.name || 'Playlist',
              artist: p.artist?.name || 'YouTube Music',
              artwork: pickBestThumb(p.thumbnails),
              source: 'ytm-playlist',
            }))
        : [];

      const payload = { tracks, playlists };
      setCached(cacheKey, payload, 120_000);
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/ytm/suggestions' && req.method === 'GET') {
      const query = (parsedUrl.searchParams.get('q') || '').trim();
      if (!query) return sendJson(res, 200, { suggestions: [], songs: [], artists: [], playlists: [] });

      const cacheKey = `ytm:sugg:${query.toLowerCase()}`;
      const cached = getCached(cacheKey);
      if (cached) return sendJson(res, 200, cached);

      const ytm = await getYTMusic();
      const [suggRes, songRes, artistRes, plRes] = await Promise.allSettled([
        ytm.getSearchSuggestions(query),
        ytm.searchSongs(query),
        ytm.searchArtists(query),
        ytm.searchPlaylists(query),
      ]);

      const suggestions = suggRes.status === 'fulfilled'
        ? (suggRes.value || []).slice(0, 4)
        : [];
      const songs = songRes.status === 'fulfilled'
        ? (songRes.value || []).map(normalizeYtmTrack).filter(Boolean).slice(0, 3)
        : [];
      const artists = artistRes.status === 'fulfilled'
        ? (artistRes.value || [])
            .filter((a) => a?.artistId || a?.name)
            .slice(0, 2)
            .map((a) => ({
              artistId: a.artistId || '',
              name: a.name || 'Artist',
              thumbnail: pickBestThumb(a.thumbnails),
              type: 'ARTIST',
            }))
        : [];
      const playlists = plRes.status === 'fulfilled'
        ? (plRes.value || [])
            .filter((p) => p?.playlistId)
            .slice(0, 2)
            .map((p) => ({
              playlistId: p.playlistId,
              name: p.name || 'Playlist',
              artist: p.artist?.name || 'YouTube Music',
              artwork: pickBestThumb(p.thumbnails),
              source: 'ytm-playlist',
            }))
        : [];

      const payload = { suggestions, songs, artists, playlists };
      setCached(cacheKey, payload, 60_000);
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/ytm/artist' && req.method === 'GET') {
      let artistId = (parsedUrl.searchParams.get('id') || '').trim();
      const artistName = (parsedUrl.searchParams.get('name') || '').trim();
      const ytm = await getYTMusic();

      if (!artistId && artistName) {
        const found = await ytm.searchArtists(artistName);
        artistId = found?.[0]?.artistId || '';
      }
      if (!artistId) return sendJson(res, 404, { error: 'Artis tidak ditemukan' });

      const cacheKey = `ytm:artist:${artistId}`;
      const cached = getCached(cacheKey);
      if (cached) return sendJson(res, 200, cached);

      const detail = await ytm.getArtist(artistId);
      let topSongs = (detail.topSongs || []).map(normalizeYtmTrack).filter(Boolean);
      try {
        const moreSongs = await ytm.getArtistSongs(artistId);
        if (moreSongs?.length > topSongs.length) {
          topSongs = moreSongs.map(normalizeYtmTrack).filter(Boolean).slice(0, 20);
        }
      } catch {
        // keep detail.topSongs
      }

      const normAlbum = (a) => ({
        albumId: a.albumId || '',
        name: a.name || 'Album',
        year: a.year || '',
        artwork: pickBestThumb(a.thumbnails),
      });

      const payload = {
        artistId,
        name: detail.name || artistName || 'Artis',
        avatar: pickBestThumb(detail.thumbnails),
        topSongs,
        albums: (detail.topAlbums || []).map(normAlbum).filter((a) => a.albumId),
        singles: (detail.topSingles || []).map(normAlbum).filter((a) => a.albumId),
        similarArtists: (detail.similarArtists || [])
          .map((s) => ({
            artistId: s.artistId || '',
            name: s.name || 'Artis',
            avatar: pickBestThumb(s.thumbnails),
          }))
          .filter((s) => s.artistId),
      };
      setCached(cacheKey, payload, 300_000);
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/ytm/album' && req.method === 'GET') {
      const albumId = (parsedUrl.searchParams.get('id') || '').trim();
      if (!albumId) return sendJson(res, 400, { error: 'albumId required' });

      const cacheKey = `ytm:album:${albumId}`;
      const cached = getCached(cacheKey);
      if (cached) return sendJson(res, 200, cached);

      const ytm = await getYTMusic();
      const album = await ytm.getAlbum(albumId);
      const art = pickBestThumb(album.thumbnails);
      const tracks = (album.songs || [])
        .map((s) => {
          const norm = normalizeYtmTrack({
            ...s,
            album: { albumId, name: album.name },
            artist: s.artist || album.artist,
            thumbnails: s.thumbnails?.length ? s.thumbnails : album.thumbnails,
          });
          return norm;
        })
        .filter(Boolean);

      const payload = {
        albumId,
        name: album.name || 'Album',
        artist: album.artist?.name || 'Artis',
        artistId: album.artist?.artistId || '',
        year: album.year || '',
        artwork: art,
        tracks,
      };
      setCached(cacheKey, payload, 300_000);
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/ytm/upnext' && req.method === 'GET') {
      const videoId = (parsedUrl.searchParams.get('videoId') || '').trim();
      if (!videoId) return sendJson(res, 400, { error: 'videoId required' });

      const cacheKey = `ytm:upnext:${videoId}`;
      const cached = getCached(cacheKey);
      if (cached) return sendJson(res, 200, cached);

      const ytm = await getYTMusic();
      const items = await ytm.getUpNexts(videoId);
      const tracks = (items || []).map(normalizeYtmTrack).filter(Boolean);
      const payload = { tracks };
      setCached(cacheKey, payload, 180_000);
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/ytm/profile' && req.method === 'GET') {
      const raw = (parsedUrl.searchParams.get('input') || '').trim();
      if (!raw) return sendJson(res, 400, { error: 'Masukkan URL profil, @handle, atau Channel ID YouTube Music.' });

      const channelId = await resolveChannelId(raw);
      const ytm = await getYTMusic();
      const browse = await ytm.constructRequest('browse', { browseId: channelId });

      const header =
        browse?.header?.musicImmersiveHeaderRenderer ||
        browse?.header?.musicVisualHeaderRenderer ||
        browse?.header?.musicHeaderRenderer ||
        {};
      const profileName = (header.title?.runs || []).map((r) => r.text).join('') || 'Profil YouTube Music';
      const avatarThumbs = header.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const profileAvatar = pickBestThumb(avatarThumbs);

      const playlistMap = new Map();
      collectPlaylistsFromNode(browse, playlistMap);

      // Also check if profile links to a full "Playlists" grid browse endpoint
      const browseStr = JSON.stringify(browse);
      const plPageMatch = browseStr.match(/"browseId":"(FEplaylist[^"]+|UC[^"]+playlists[^"]*)"/);
      if (plPageMatch && playlistMap.size < 30) {
        try {
          const more = await ytm.constructRequest('browse', { browseId: plPageMatch[1] });
          collectPlaylistsFromNode(more, playlistMap);
        } catch {
          // optional enhancement
        }
      }

      // Fallback: extract any public PL... / OLAK... / RDCLAK... playlist IDs found on the page
      if (playlistMap.size === 0) {
        const re = /"playlistId":"(PL[A-Za-z0-9_-]{10,}|RDCLAK[A-Za-z0-9_-]{10,}|OLAK[A-Za-z0-9_-]{10,})"/g;
        const ids = [...new Set([...browseStr.matchAll(re)].map((m) => m[1]))].slice(0, 20);
        for (const id of ids) {
          playlistMap.set(id, { playlistId: id, title: `Playlist (${id.slice(0, 8)})`, subtitle: '', artwork: '' });
        }
      }

      return sendJson(res, 200, {
        channelId,
        name: profileName,
        avatar: profileAvatar,
        playlists: [...playlistMap.values()],
      });
    }

    if (pathname === '/api/ytm/playlist' && req.method === 'GET') {
      const raw = parsedUrl.searchParams.get('id') || '';
      const playlistId = extractPlaylistId(raw);
      if (!playlistId) return sendJson(res, 400, { error: 'ID/URL playlist tidak valid' });

      const ytm = await getYTMusic();
      const [info, videos] = await Promise.all([
        ytm.getPlaylist(playlistId).catch(() => null),
        ytm.getPlaylistVideos(playlistId),
      ]);
      const tracks = (videos || []).map(normalizeYtmTrack).filter(Boolean);
      return sendJson(res, 200, {
        playlistId,
        name: info?.name || `YT Music Playlist (${playlistId.slice(0, 6)})`,
        artist: info?.artist?.name || 'YouTube Music',
        tracks,
      });
    }

    if (pathname === '/api/spotify/playlist' && req.method === 'GET') {
      const raw = String(parsedUrl.searchParams.get('url') || '').trim();
      const spMatch =
        raw.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\/([A-Za-z0-9]+)/i) ||
        raw.match(/spotify:playlist:([A-Za-z0-9]+)/i) ||
        raw.match(/^([A-Za-z0-9]{22})$/);
      const playlistId = spMatch ? spMatch[1] : '';
      if (!playlistId) {
        return sendJson(res, 400, { error: 'URL/ID playlist Spotify tidak valid' });
      }

      const embedRes = await fetch(`https://open.spotify.com/embed/playlist/${encodeURIComponent(playlistId)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!embedRes.ok) {
        return sendJson(res, embedRes.status === 404 ? 404 : 502, {
          error: 'Playlist Spotify tidak ditemukan atau bersifat privat.',
        });
      }
      const html = await embedRes.text();
      const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (!m) {
        return sendJson(res, 502, { error: 'Gagal membaca data playlist Spotify.' });
      }
      const data = JSON.parse(m[1]);
      const entity = data?.props?.pageProps?.state?.data?.entity;
      const rawTracks = Array.isArray(entity?.trackList) ? entity.trackList : [];
      if (!rawTracks.length) {
        return sendJson(res, 404, { error: 'Playlist Spotify kosong atau privat.' });
      }

      const ytm = await getYTMusic();
      const limited = rawTracks.slice(0, 60);
      const tracks = [];
      const seenIds = new Set();
      const batchSize = 6;

      for (let i = 0; i < limited.length; i += batchSize) {
        const batch = limited.slice(i, i + batchSize);
        const settled = await Promise.allSettled(
          batch.map((t) => {
            const title = String(t?.title || '').trim();
            const artist = String(t?.subtitle || '').replace(/\u00a0/g, ' ').trim();
            return title ? ytm.searchSongs(`${title} ${artist}`.trim()) : Promise.resolve([]);
          })
        );
        for (const r of settled) {
          if (r.status !== 'fulfilled' || !Array.isArray(r.value) || !r.value.length) continue;
          const norm = normalizeYtmTrack(r.value[0]);
          if (norm?.videoId && !seenIds.has(norm.videoId)) {
            seenIds.add(norm.videoId);
            tracks.push(norm);
          }
        }
      }

      return sendJson(res, 200, {
        playlistId,
        name: entity?.name || `Spotify Playlist (${playlistId.slice(0, 6)})`,
        artist: 'Spotify',
        totalSpotify: rawTracks.length,
        tracks,
      });
    }

    // ---- Multi-Source Synced Lyrics Waterfall (+ credit filter + auto CJK -> Latin) ----
    // Order: 1) LRCLIB -> 2) NetEase (synced LRC, checks top 3) -> 3) YT Music native -> 4) lyrics.ovh
    if (pathname === '/api/lyrics' && req.method === 'GET') {
      const artist = (parsedUrl.searchParams.get('artist') || '').trim();
      const title = (parsedUrl.searchParams.get('title') || '').trim();
      const videoId = (parsedUrl.searchParams.get('videoId') || '').trim();
      if (!title) return sendJson(res, 200, { syncedLyrics: '', plainLyrics: '', hasCjk: false, source: '' });

      const cleanTitle = title.replace(/\s*\([^)]*\)|\s*\[[^\]]*\]/g, '').trim() || title;
      const primaryArtist = artist.split(',')[0].trim();
      const cacheKey = `lyrics:v6:${primaryArtist.toLowerCase()}:${cleanTitle.toLowerCase()}:${videoId}`;
      const cached = getCached(cacheKey);
      if (cached) return sendJson(res, 200, cached);

      const CREDIT_LINE_RE = /^(?:作词|作詞|作曲|编曲|編曲|制作人?|製作人?|混音|母带|母帶|录音|錄音|监制|監製|出品|发行|發行|企划|企劃|统筹|統籌|演唱|歌手|词|詞|曲|by|lyricist|composer|arranger|producer|mixed\s*by|mastered\s*by|written\s*by|vocal)\s*[:：\-]/i;
      const PLACEHOLDER_RE = /(纯音乐|純音樂|请欣赏|請欣賞|无歌词|無歌詞|no\s+lyrics|instrumental\s+only|this\s+is\s+an\s+instrumental)/i;

      const isValidLyrics = (raw = '') => {
        if (!raw || typeof raw !== 'string') return false;
        const lines = raw
          .split('\n')
          .map((l) => l.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim())
          .filter((l) => l.length > 0 && !CREDIT_LINE_RE.test(l) && !PLACEHOLDER_RE.test(l));
        const charCount = lines.reduce((acc, l) => acc + l.length, 0);
        return lines.length >= 4 && charCount >= 25;
      };

      const stripLeadingCredits = (raw = '') => {
        if (!raw) return '';
        return raw
          .split('\n')
          .filter((line) => {
            const text = line.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim();
            if (!text) return true;
            return !CREDIT_LINE_RE.test(text) && !PLACEHOLDER_RE.test(text);
          })
          .join('\n')
          .trim();
      };

      let synced = '';
      let plain = '';
      let source = '';

      // 1) LRCLIB
      try {
        const url = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(primaryArtist)}&track_name=${encodeURIComponent(cleanTitle)}`;
        let data = null;
        const lr = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (lr.ok) {
          data = await lr.json();
        } else {
          const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${primaryArtist} ${cleanTitle}`)}`;
          const sr = await fetch(searchUrl, { signal: AbortSignal.timeout(5000) });
          const arr = sr.ok ? await sr.json() : [];
          if (Array.isArray(arr)) {
            data = arr.find((x) => isValidLyrics(x.syncedLyrics)) || arr.find((x) => isValidLyrics(x.plainLyrics)) || null;
          }
        }
        if (data && isValidLyrics(data.syncedLyrics)) {
          synced = stripLeadingCredits(data.syncedLyrics);
          plain = isValidLyrics(data.plainLyrics) ? stripLeadingCredits(data.plainLyrics) : '';
          source = 'LRCLIB';
        } else if (data && isValidLyrics(data.plainLyrics)) {
          plain = stripLeadingCredits(data.plainLyrics);
          source = 'LRCLIB';
        }
      } catch {
        // continue waterfall
      }

      // 2) NetEase Cloud Music (checks top 3 results to skip credit-only / instrumental matches)
      if (!synced) {
        try {
          const neSearchUrl = `https://music.163.com/api/search/get?s=${encodeURIComponent(`${cleanTitle} ${primaryArtist}`)}&type=1&limit=3`;
          const nsr = await fetch(neSearchUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(5000),
          });
          if (nsr.ok) {
            const nsj = await nsr.json();
            const songs = nsj?.result?.songs || [];
            for (const s of songs.slice(0, 3)) {
              if (!s?.id) continue;
              const lrcUrl = `https://music.163.com/api/song/lyric?id=${s.id}&lv=1`;
              const lr = await fetch(lrcUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0' },
                signal: AbortSignal.timeout(5000),
              });
              if (!lr.ok) continue;
              const lj = await lr.json();
              const rawLrc = lj?.lrc?.lyric || '';
              if (!isValidLyrics(rawLrc)) continue;
              if (/\[\d{1,2}:\d{2}/.test(rawLrc)) {
                synced = stripLeadingCredits(rawLrc);
                source = 'NetEase';
                break;
              } else if (!plain) {
                plain = stripLeadingCredits(rawLrc);
                source = 'NetEase';
              }
            }
          }
        } catch {
          // continue waterfall
        }
      }

      // 3) YouTube Music native lyrics (when videoId is provided)
      if (!synced && !plain && videoId) {
        try {
          const ytm = await getYTMusic();
          const timed = await ytm.getTimedLyrics(videoId).catch(() => null);
          if (Array.isArray(timed) && timed.length) {
            const toLrcTime = (ms) => {
              const sec = Math.max(0, ms / 1000);
              const m = Math.floor(sec / 60);
              const s = (sec % 60).toFixed(2).padStart(5, '0');
              return `[${String(m).padStart(2, '0')}:${s}]`;
            };
            const candidate = timed
              .filter((x) => x.text)
              .map((x) => `${toLrcTime(x.startTimeMs || 0)} ${x.text}`)
              .join('\n');
            if (isValidLyrics(candidate)) {
              synced = stripLeadingCredits(candidate);
              source = 'YT Music';
            }
          }
          if (!synced) {
            const ytPlain = await ytm.getLyrics(videoId).catch(() => null);
            const candidate = Array.isArray(ytPlain) ? ytPlain.join('\n') : '';
            if (isValidLyrics(candidate)) {
              plain = stripLeadingCredits(candidate);
              source = 'YT Music';
            }
          }
        } catch {
          // continue waterfall
        }
      }

      // 4) lyrics.ovh (plain lyrics fallback)
      if (!synced && !plain && primaryArtist) {
        try {
          const ovhUrl = `https://api.lyrics.ovh/v1/${encodeURIComponent(primaryArtist)}/${encodeURIComponent(cleanTitle)}`;
          const or = await fetch(ovhUrl, { signal: AbortSignal.timeout(5000) });
          if (or.ok) {
            const oj = await or.json();
            if (isValidLyrics(oj?.lyrics)) {
              plain = stripLeadingCredits(oj.lyrics);
              source = 'lyrics.ovh';
            }
          }
        } catch {
          // no lyrics found
        }
      }

      const cjk = hasCjkText(synced || plain);
      const payload = {
        syncedLyrics: synced,
        plainLyrics: plain,
        hasCjk: cjk,
        source,
        romanizedSyncedLyrics: cjk && synced ? await romanizeLyricsBlock(synced) : '',
        romanizedPlainLyrics: cjk && plain ? await romanizeLyricsBlock(plain) : '',
      };
      setCached(cacheKey, payload, synced ? 600_000 : 120_000);
      return sendJson(res, 200, payload);
    }

    // Trending tracks (Audius)
    if (pathname === '/api/trending' && req.method === 'GET') {
      const genre = parsedUrl.searchParams.get('genre') || '';
      const time = parsedUrl.searchParams.get('time') || 'week';
      const limit = Math.min(Number(parsedUrl.searchParams.get('limit')) || 24, 50);
      const q = new URLSearchParams({ time, limit: String(limit) });
      if (genre && genre !== 'All') q.set('genre', genre);
      const json = await fetchAudiusJson(`/tracks/trending?${q.toString()}`);
      const tracks = (json.data || []).map(normalizeAudiusTrack);
      return sendJson(res, 200, { tracks });
    }

    // Search (Local + Audius)
    if (pathname === '/api/search' && req.method === 'GET') {
      const query = (parsedUrl.searchParams.get('q') || '').trim();
      if (!query) return sendJson(res, 200, { tracks: [] });
      const lower = query.toLowerCase();
      const localMatches = localTracksCache
        .filter((t) => t.title.toLowerCase().includes(lower) || t.artist.toLowerCase().includes(lower))
        .map(({ filePath, ...rest }) => rest);

      let audiusMatches = [];
      try {
        const json = await fetchAudiusJson(`/tracks/search?query=${encodeURIComponent(query)}&limit=25`);
        audiusMatches = (json.data || []).map(normalizeAudiusTrack);
      } catch (err) {
        console.warn('Audius search error:', err.message);
      }

      return sendJson(res, 200, { tracks: [...localMatches, ...audiusMatches] });
    }

    // Local library
    if (pathname === '/api/local' && req.method === 'GET') {
      const rescan = parsedUrl.searchParams.get('rescan') === '1';
      if (rescan) scanLocalTracks();
      const tracks = localTracksCache.map(({ filePath, ...rest }) => rest);
      return sendJson(res, 200, { tracks, folder: MUSIC_DIR });
    }

    // Audio streaming endpoints
    if (pathname.startsWith('/api/stream/local/') && req.method === 'GET') {
      const encodedRel = pathname.slice('/api/stream/local/'.length);
      return streamLocalFile(req, res, encodedRel);
    }

    if (pathname.startsWith('/api/stream/audius/') && req.method === 'GET') {
      const trackId = decodeURIComponent(pathname.slice('/api/stream/audius/'.length));
      return proxyAudiusStream(req, res, trackId);
    }

    if (pathname.startsWith('/api/stream/ytm/') && req.method === 'GET') {
      const videoId = decodeURIComponent(pathname.slice('/api/stream/ytm/'.length));
      const quality = parsedUrl.searchParams.get('quality') || 'high';
      return proxyYtmStream(req, res, videoId, quality);
    }

    if (pathname.startsWith('/api/download/ytm/') && req.method === 'GET') {
      const videoId = decodeURIComponent(pathname.slice('/api/download/ytm/'.length));
      const quality = normalizeYtmQuality(parsedUrl.searchParams.get('quality') || 'high');
      const title = parsedUrl.searchParams.get('title') || videoId;
      const artist = parsedUrl.searchParams.get('artist') || '';
      if (!YTM_VIDEO_ID_RE.test(videoId)) {
        res.writeHead(400);
        return res.end('Invalid video ID');
      }
      const cleanName = (s) => String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim();
      const baseName = cleanName(artist ? `${artist} - ${title}` : title).slice(0, 120) || videoId;
      let closed = false;
      req.on('close', () => { closed = true; });
      try {
        await streamYtmChunked(videoId, quality, {
          isAborted: () => closed || res.destroyed || res.writableEnded,
          onStart: ({ info, total }) => {
            const ext = (info.mime || '').includes('webm') ? 'webm' : 'm4a';
            const fileName = `${baseName}.${ext}`;
            const headers = {
              'Content-Type': info.mime || 'audio/mp4',
              'Content-Disposition': `attachment; filename="${fileName.replace(/"/g, '')}"`,
              'Cache-Control': 'no-store',
            };
            if (total > 0) headers['Content-Length'] = String(total);
            res.writeHead(200, headers);
          },
          onChunk: async (value) => {
            if (!res.writableEnded && !res.destroyed) {
              if (!res.write(value)) {
                await new Promise((r) => res.once('drain', r));
              }
            }
          },
        });
        if (!res.writableEnded && !res.destroyed) res.end();
      } catch {
        if (!res.headersSent) {
          res.writeHead(502);
          res.end('Download failed');
        } else if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      }
      return;
    }

    if (pathname === '/api/download/batch' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const cleanName = (s) => String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim();
      const quality = normalizeYtmQuality(body.quality || 'high');
      const folderName = cleanName(body.name || 'Downloads').slice(0, 80) || 'Downloads';
      const tracks = Array.isArray(body.tracks) ? body.tracks.slice(0, 100) : [];
      if (!tracks.length) return sendJson(res, 400, { error: 'Daftar lagu kosong' });

      const targetDir = path.join(MUSIC_DIR, folderName);
      fs.mkdirSync(targetDir, { recursive: true });

      let downloaded = 0;
      let skipped = 0;
      let failed = 0;

      for (const t of tracks) {
        const videoId = t?.videoId || (String(t?.id || '').startsWith('ytm:') ? String(t.id).slice(4) : '');
        if (!YTM_VIDEO_ID_RE.test(videoId)) {
          skipped++;
          continue;
        }
        const artist = String(t.artist || '').split(',')[0].trim();
        const title = String(t.title || videoId).trim();
        const baseName = cleanName(artist ? `${artist} - ${title}` : title).slice(0, 120) || videoId;
        const outPath = path.join(targetDir, `${baseName}.m4a`);
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 16384) {
          skipped++;
          continue;
        }
        const tmpPath = `${outPath}.part`;
        const ws = fs.createWriteStream(tmpPath);
        try {
          await streamYtmChunked(videoId, quality, {
            isAborted: () => false,
            onChunk: async (value) => {
              if (!ws.write(Buffer.from(value))) {
                await new Promise((r) => ws.once('drain', r));
              }
            },
          });
          await new Promise((r) => ws.end(r));
          if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 16384) {
            fs.renameSync(tmpPath, outPath);
            downloaded++;
          } else {
            try { fs.unlinkSync(tmpPath); } catch {}
            failed++;
          }
        } catch {
          await new Promise((r) => ws.end(r));
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
          failed++;
        }
      }

      scanLocalTracks();
      return sendJson(res, 200, { ok: true, folder: targetDir, downloaded, skipped, failed });
    }

    // Static files
    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) sendJson(res, 500, { error: err.message || 'Internal error' });
  }
});

// Keep SSE connections alive on OBS Browser Source
setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': ping\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, 20_000);

server.listen(PORT, HOST, () => {
  console.log(`\n  ValMusic running!`);
  console.log(`  Web Player  : http://localhost:${PORT}`);
  console.log(`  OBS Overlay : http://localhost:${PORT}/overlay`);
  console.log(`  Local Music : ${MUSIC_DIR}`);
  console.log(`  YT Cookies  : ${YTDLP_COOKIES && fs.existsSync(YTDLP_COOKIES) ? `Loaded (${YTDLP_COOKIES})` : 'Not found'}\n`);
});
