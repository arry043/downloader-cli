// Movie search over the public v2 movie catalog API. Zero dependencies, Node 22+.
// Returns plain movie metadata plus a validated magnet link per downloadable file.

export const ENDPOINTS = Object.freeze(['https://movies-api.accel.li', 'https://yts.pw']);

const QUALITY_RE = /\b(480p|720p|1080p|2160p|4k|3d)\b/i;
const HASH_RE = /^[a-f0-9]{40}$/;
const MAGNET_RE = /^magnet:\?xt=urn:btih:[a-f0-9]{40}(&dn=[A-Za-z0-9\-_.!~*'()%]{1,600})?$/;
const MAX_QUERY = 200;
const MAX_BODY = 4 * 1024 * 1024; // 4 MiB per catalog response
const TIMEOUT_MS = 8000;
const PAGE = 50;

// Strip ANSI/OSC escape sequences, C0/C1 controls, bidi overrides and zero-width chars.
export function sanitize(value, max = 200) {
  if (value == null) return '';
  return String(value)
    .replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)?/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function isMagnet(value) {
  return typeof value === 'string' && MAGNET_RE.test(value);
}

function normQuality(value) {
  if (value == null || value === '') return undefined;
  const q = String(value).trim().toLowerCase();
  if (q === '4k') return '2160p';
  if (!/^(480p|720p|1080p|2160p|3d)$/.test(q))
    throw new Error(`Unsupported quality: ${sanitize(value, 20)}`);
  return q;
}

function normYear(value) {
  if (value == null || value === '') return undefined;
  const y = Number(value);
  if (!Number.isInteger(y) || y < 1888 || y > 2100)
    throw new Error(`Invalid year: ${sanitize(value, 20)}`);
  return y;
}

export const normTitle = (s) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export function parseQuery(input) {
  let title = sanitize(input, MAX_QUERY + 1);
  let quality;
  const q = title.match(QUALITY_RE);
  if (q) {
    const rest = (title.slice(0, q.index) + title.slice(q.index + q[0].length))
      .replace(/\s+/g, ' ')
      .trim();
    if (rest) [title, quality] = [rest, q[1]];
  }
  let year;
  const y = title.match(/\s+\(?((?:18|19|20)\d{2})\)?$/);
  // Only treat a trailing number as a year if it is plausible ("Blade Runner 2049" stays a title).
  if (y && y.index > 0 && Number(y[1]) <= new Date().getFullYear() + 2) {
    [title, year] = [title.slice(0, y.index).trim(), y[1]];
  }
  return { title, year, quality };
}

function makeMagnet(hash, name) {
  const dn = encodeURIComponent(name)
    .slice(0, 600)
    .replace(/%[0-9A-F]?$/i, '');
  const magnet = `magnet:?xt=urn:btih:${hash}${dn ? `&dn=${dn}` : ''}`;
  if (!isMagnet(magnet)) throw new Error('Invalid magnet');
  return magnet;
}

function toBytes(file) {
  const raw = Number(file.size_bytes);
  if (Number.isFinite(raw) && raw > 0) return Math.min(Math.round(raw), Number.MAX_SAFE_INTEGER);
  const m = String(file.size ?? '').match(/^\s*([\d.]+)\s*(B|KB|MB|GB|TB)\s*$/i);
  if (!m) return 0;
  const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[m[2].toUpperCase()];
  const n = Math.round(Number(m[1]) * mult);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

async function readJson(response) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (declared > MAX_BODY) throw new Error('Response too large');
  let text;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY) {
        await reader.cancel().catch(() => {});
        throw new Error('Response too large');
      }
      chunks.push(value);
    }
    text = Buffer.concat(chunks).toString('utf8');
  } else if (typeof response.text === 'function') {
    text = await response.text();
    if (text.length > MAX_BODY) throw new Error('Response too large');
  } else if (typeof response.json === 'function') {
    return response.json();
  } else {
    throw new Error('Unreadable response');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON');
  }
}

function readCatalog(body, want) {
  const data = body?.data;
  if (body?.status !== 'ok' || !data || typeof data !== 'object')
    throw new Error('Invalid catalog response');
  if (Number(data.movie_count) === 0 || data.movies == null) {
    if (Number(data.movie_count) > 0) throw new Error('Catalog listed movies but sent none');
    return [];
  }
  if (!Array.isArray(data.movies)) throw new Error('Invalid movie list');

  const out = new Map();
  let seen = 0;
  let readable = 0;
  for (const movie of data.movies) {
    if (!movie || !Array.isArray(movie.torrents)) continue;
    const title = sanitize(movie.title_english || movie.title, 200);
    const year = Number(movie.year);
    if (!title) continue;
    for (const file of movie.torrents) {
      seen++;
      const hash = typeof file?.hash === 'string' ? file.hash.trim().toLowerCase() : '';
      if (!HASH_RE.test(hash)) continue;
      readable++;
      const quality = sanitize(file.quality, 12).toLowerCase();
      if (!/^[0-9a-z]{1,12}$/.test(quality)) continue;
      if (want.year && year !== want.year) continue;
      if (want.quality && quality !== want.quality) continue;
      if (out.has(hash)) continue;
      const codec = sanitize(file.video_codec, 16) || 'unknown';
      const type = sanitize(file.type, 16);
      const name = [
        title,
        Number.isInteger(year) && `(${year})`,
        quality,
        type,
        codec !== 'unknown' && codec,
      ]
        .filter(Boolean)
        .join(' ');
      out.set(hash, {
        title,
        year: Number.isInteger(year) ? year : 0,
        quality,
        size: toBytes(file),
        seeds: Math.max(0, Math.floor(Number(file.seeds)) || 0),
        magnet: makeMagnet(hash, name),
        hash,
        codec,
      });
    }
  }
  if (seen > 0 && readable === 0) throw new Error('No readable files in catalog response');
  return [...out.values()];
}

function rank(results, title, limit) {
  const target = normTitle(title);
  return results
    .map((r) => ({ r, exact: normTitle(r.title) === target ? 1 : 0 }))
    .sort((a, b) => b.exact - a.exact || b.r.seeds - a.r.seeds || b.r.year - a.r.year)
    .slice(0, limit)
    .map((x) => x.r);
}

/**
 * Search movies. Resolves [] for a genuine no-match; throws an Error when every
 * provider endpoint fails or returns unreadable data.
 * @returns {Promise<Array<{title:string,year:number,quality:string,size:number,seeds:number,magnet:string,hash:string,codec:string}>>}
 */
export async function searchMovies(
  query,
  { quality, year, limit = 20, request = fetch, endpoints = ENDPOINTS, timeoutMs = TIMEOUT_MS } = {},
) {
  if (typeof query !== 'string') throw new Error('Query must be a string');
  if (query.length > MAX_QUERY) throw new Error(`Query too long (max ${MAX_QUERY} characters)`);
  const parsed = parseQuery(query);
  if (!parsed.title) throw new Error('Enter a movie title');
  const want = {
    quality: normQuality(quality ?? parsed.quality),
    year: normYear(year ?? parsed.year),
  };
  const max = Math.min(PAGE, Math.max(1, Math.floor(Number(limit)) || 20));

  let lastError;
  for (const endpoint of endpoints) {
    const url = new URL('/api/v2/list_movies.json', endpoint);
    url.searchParams.set('query_term', parsed.title);
    url.searchParams.set('limit', String(PAGE));
    url.searchParams.set('sort_by', 'seeds');
    if (want.quality) url.searchParams.set('quality', want.quality === '3d' ? '3D' : want.quality);
    try {
      const response = await request(url, {
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
        headers: { accept: 'application/json' },
      });
      if (!response?.ok) throw new Error(`HTTP ${response?.status ?? 'error'}`);
      const body = await readJson(response);
      const rows = readCatalog(body, want);
      // A trailing number can belong to the title, as in "Death Race 2000".
      if (parsed.year && !query.includes('(' + parsed.year + ')')) {
        const literal = parsed.title + ' ' + parsed.year;
        const matches = readCatalog(body, { ...want, year: normYear(year) }).filter(
          (row) => normTitle(row.title) === normTitle(literal),
        );
        if (matches.length && !rows.some((row) => normTitle(row.title) === normTitle(parsed.title))) {
          return rank(matches, literal, max);
        }
      }
      return rank(rows, parsed.title, max);
    } catch (error) {
      lastError = error;
    }
  }
  const reason =
    lastError?.name === 'TimeoutError'
      ? 'timed out'
      : sanitize(lastError?.cause?.code || lastError?.message || 'unknown error', 80);
  throw new Error(`Movie search unavailable (${reason})`, { cause: lastError });
}
