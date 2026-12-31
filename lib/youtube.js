const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

const searchCache = new Map();
const suggestCache = new Map();
const metaCache = new Map();

const SEARCH_TTL_MS = 60 * 1000;
const SUGGEST_TTL_MS = 30 * 1000;
const META_TTL_MS = 10 * 60 * 1000;

function pruneCache(cache, maxSize = 200) {
  const now = Date.now();
  for (const [k, v] of cache) {
    if (v.expiresAt <= now) cache.delete(k);
  }
  while (cache.size > maxSize) {
    const firstKey = cache.keys().next().value;
    cache.delete(firstKey);
  }
}

function extractVideoId(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (VIDEO_ID_RE.test(trimmed)) return trimmed;

  let url;
  try {
    url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^www\.|^m\.|^music\./, '').toLowerCase();
  if (host === 'youtu.be') {
    const seg = url.pathname.split('/').filter(Boolean)[0];
    return seg && VIDEO_ID_RE.test(seg) ? seg : null;
  }

  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v');
    if (v && VIDEO_ID_RE.test(v)) return v;

    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && ['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
      return VIDEO_ID_RE.test(parts[1]) ? parts[1] : null;
    }
  }

  return null;
}

function readText(node) {
  if (!node) return '';
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map((r) => r.text || '').join('');
  return '';
}

function pickThumbnail(videoId, thumbObj) {
  const list = thumbObj?.thumbnails;
  if (Array.isArray(list) && list.length > 0) {
    const preferred = list.find((t) => t.width >= 320 && t.width <= 640) || list[list.length - 1];
    if (preferred?.url) return preferred.url;
  }
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

function parseDurationToSeconds(text) {
  if (!text || typeof text !== 'string') return 0;
  const parts = text.split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function formatCompactViews(text) {
  if (!text) return '';
  return text.replace(/\s*views?/i, '').trim();
}

function formatIsoDuration(iso) {
  if (!iso) return { duration: '', durationSec: 0 };
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return { duration: '', durationSec: 0 };
  const h = parseInt(match[1] || '0', 10);
  const m = parseInt(match[2] || '0', 10);
  const s = parseInt(match[3] || '0', 10);
  const total = h * 3600 + m * 60 + s;
  const pad = (n) => String(n).padStart(2, '0');
  const duration = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return { duration, durationSec: total };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function searchWithDataApi(query, limit, apiKey) {
  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
  searchUrl.searchParams.set('part', 'snippet');
  searchUrl.searchParams.set('type', 'video');
  searchUrl.searchParams.set('maxResults', String(Math.min(limit, 25)));
  searchUrl.searchParams.set('q', query);
  searchUrl.searchParams.set('videoEmbeddable', 'true');
  searchUrl.searchParams.set('key', apiKey);

  const res = await fetchWithTimeout(searchUrl.toString());
  if (!res.ok) throw new Error(`YouTube API search failed (${res.status})`);
  const data = await res.json();
  const items = Array.isArray(data.items) ? data.items : [];
  if (items.length === 0) return [];

  const ids = items.map((i) => i.id?.videoId).filter(Boolean).join(',');
  let detailsMap = new Map();

  if (ids) {
    const detUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    detUrl.searchParams.set('part', 'contentDetails,statistics');
    detUrl.searchParams.set('id', ids);
    detUrl.searchParams.set('key', apiKey);
    const detRes = await fetchWithTimeout(detUrl.toString());
    if (detRes.ok) {
      const detData = await detRes.json();
      for (const v of detData.items || []) {
        detailsMap.set(v.id, v);
      }
    }
  }

  return items
    .map((item) => {
      const id = item.id?.videoId;
      if (!id) return null;
      const snip = item.snippet || {};
      const det = detailsMap.get(id);
      const { duration, durationSec } = formatIsoDuration(det?.contentDetails?.duration);
      const viewsNum = det?.statistics?.viewCount ? Number(det.statistics.viewCount) : 0;
      const views = viewsNum ? formatNumberCompact(viewsNum) : '';
      const isLive = snip.liveBroadcastContent === 'live';

      return {
        id,
        title: snip.title || 'Untitled',
        channel: snip.channelTitle || 'YouTube',
        duration: isLive ? 'LIVE' : duration,
        durationSec,
        views,
        published: '',
        thumbnail: snip.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
        isLive,
      };
    })
    .filter(Boolean);
}

function formatNumberCompact(num) {
  if (num >= 1e9) return `${(num / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  if (num >= 1e6) return `${(num / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1e3) return `${(num / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return String(num);
}

function collectVideoRenderers(node, out, seen, limit) {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out, seen, limit);
      if (out.length >= limit) return;
    }
    return;
  }

  const vr = node.videoRenderer;
  if (vr && vr.videoId && VIDEO_ID_RE.test(vr.videoId) && !seen.has(vr.videoId)) {
    seen.add(vr.videoId);
    const title = readText(vr.title);
    const channel = readText(vr.ownerText) || readText(vr.longBylineText) || 'YouTube';
    const rawDuration = readText(vr.lengthText);
    const badges = Array.isArray(vr.badges)
      ? vr.badges.map((b) => b.metadataBadgeRenderer?.label || '').join(' ')
      : '';
    const isLive =
      !rawDuration &&
      (/LIVE/i.test(badges) ||
        (Array.isArray(vr.thumbnailOverlays) &&
          vr.thumbnailOverlays.some(
            (o) => o.thumbnailOverlayTimeStatusRenderer?.style === 'LIVE'
          )));

    const viewsRaw = readText(vr.shortViewCountText) || readText(vr.viewCountText);
    const published = readText(vr.publishedTimeText);
    const channelAvatar =
      vr.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail
        ?.thumbnails?.[0]?.url || '';

    out.push({
      id: vr.videoId,
      title: title || 'Untitled',
      channel,
      channelAvatar,
      duration: isLive ? 'LIVE' : rawDuration,
      durationSec: isLive ? 0 : parseDurationToSeconds(rawDuration),
      views: formatCompactViews(viewsRaw),
      published,
      thumbnail: pickThumbnail(vr.videoId, vr.thumbnail),
      isLive,
    });
    return;
  }

  for (const key of Object.keys(node)) {
    if (key === 'contents' || key === 'itemSectionRenderer' || key === 'primaryContents' ||
        key === 'twoColumnSearchResultsRenderer' || key === 'sectionListRenderer' ||
        key === 'richItemRenderer' || key === 'content' || key === 'items') {
      collectVideoRenderers(node[key], out, seen, limit);
      if (out.length >= limit) return;
    }
  }
}

async function searchYouTube(query, limit = 18) {
  const cleanQuery = (query || '').trim().slice(0, 120);
  if (!cleanQuery) return [];

  // If the user pasted a direct YouTube link or video ID, resolve it immediately.
  const directId = extractVideoId(cleanQuery);
  if (directId) {
    const meta = await getVideoMeta(directId);
    return meta ? [meta] : [];
  }

  const cacheKey = `${cleanQuery.toLowerCase()}::${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let results = [];
  if (process.env.YOUTUBE_API_KEY) {
    try {
      results = await searchWithDataApi(cleanQuery, limit, process.env.YOUTUBE_API_KEY);
    } catch {
      results = [];
    }
  }

  if (results.length === 0) {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}&sp=EgIQAQ%3D%3D`;
    const res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html,application/xhtml+xml',
      },
    });
    if (!res.ok) {
      throw new Error(`YouTube search returned HTTP ${res.status}`);
    }
    const html = await res.text();
    const match = html.match(/var ytInitialData = ({.+?});<\/script>/);
    if (match) {
      const data = JSON.parse(match[1]);
      const seen = new Set();
      collectVideoRenderers(data.contents, results, seen, limit);
    }
  }

  pruneCache(searchCache);
  searchCache.set(cacheKey, {
    data: results,
    expiresAt: Date.now() + SEARCH_TTL_MS,
  });

  return results;
}

async function getSuggestions(query) {
  const cleanQuery = (query || '').trim().slice(0, 80);
  if (!cleanQuery || cleanQuery.length < 2) return [];
  if (extractVideoId(cleanQuery)) return [];

  const cacheKey = cleanQuery.toLowerCase();
  const cached = suggestCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  try {
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(cleanQuery)}`;
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': USER_AGENT } }, 3500);
    if (!res.ok) return [];
    const data = await res.json();
    const suggestions = Array.isArray(data?.[1]) ? data[1].slice(0, 6) : [];
    pruneCache(suggestCache);
    suggestCache.set(cacheKey, {
      data: suggestions,
      expiresAt: Date.now() + SUGGEST_TTL_MS,
    });
    return suggestions;
  } catch {
    return [];
  }
}

async function getVideoMeta(videoIdOrUrl) {
  const id = extractVideoId(videoIdOrUrl);
  if (!id) return null;

  const cached = metaCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  let meta = {
    id,
    title: 'YouTube Video',
    channel: 'YouTube',
    duration: '',
    durationSec: 0,
    views: '',
    published: '',
    thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    isLive: false,
  };

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`;
    const res = await fetchWithTimeout(oembedUrl, { headers: { 'User-Agent': USER_AGENT } }, 4500);
    if (res.ok) {
      const data = await res.json();
      meta.title = data.title || meta.title;
      meta.channel = data.author_name || meta.channel;
      meta.thumbnail = data.thumbnail_url || meta.thumbnail;
    }
  } catch {
    // keep fallback metadata
  }

  pruneCache(metaCache);
  metaCache.set(id, {
    data: meta,
    expiresAt: Date.now() + META_TTL_MS,
  });

  return meta;
}

module.exports = {
  extractVideoId,
  searchYouTube,
  getSuggestions,
  getVideoMeta,
};
