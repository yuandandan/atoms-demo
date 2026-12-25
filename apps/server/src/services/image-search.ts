import type { ImageSearchProvider, ImageSearchResult } from '@atoms-demo/shared';
import { env, getEffectiveImageSearchProvider } from '../config.js';
import { logInfo } from '../middleware/logger.js';

export type ImageOrientation = 'landscape' | 'portrait' | 'squarish';

export interface SearchImagesInput {
  query: string;
  count?: number;
  orientation?: ImageOrientation;
}

export interface SearchImagesOutput {
  ok: boolean;
  provider: ImageSearchProvider;
  query: string;
  images: ImageSearchResult[];
  error?: string;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;
const searchCache = new Map<string, { expiresAt: number; data: SearchImagesOutput }>();

const WIKIMEDIA_USER_AGENT =
  'AtomsDemoBuilder/1.0 (https://github.com/atoms-demo; contact@atoms-demo.dev)';

// Serialize Wikimedia CirrusSearch requests to avoid triggering `cirrussearch-too-busy-error`
// when the LLM issues multiple parallel searchImages tool calls in a single step.
let wikimediaQueue: Promise<void> = Promise.resolve();
let lastWikimediaRequestAt = 0;

async function withWikimediaThrottle<T>(fn: () => Promise<T>): Promise<T> {
  const prev = wikimediaQueue;
  let release!: () => void;
  wikimediaQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    const gap = Date.now() - lastWikimediaRequestAt;
    if (gap < 300) {
      await sleep(300 - gap);
    }
    lastWikimediaRequestAt = Date.now();
    return await fn();
  } finally {
    release();
  }
}

function cleanWikimediaUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.startsWith('utm_')) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

const NON_PHOTO_FILENAME_RE =
  /(icon|logo|diagram|chart|graph|map|flag|coat_of_arms|signature|linguistique|wikipedia|wikisource|screenshot|symbol|emblem|seal|stamp|blueprint|schema|vector|placeholder|blank)/i;

function getCacheKey(provider: string, query: string, count: number, orientation?: string): string {
  return `${provider}|${query.trim().toLowerCase()}|${count}|${orientation ?? 'any'}`;
}

function getCached(key: string): SearchImagesOutput | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    searchCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key: string, data: SearchImagesOutput): void {
  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = searchCache.keys().next().value;
    if (firstKey) searchCache.delete(firstKey);
  }
  searchCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

function stripHtml(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveProviderChain(): ImageSearchProvider[] {
  const chain: ImageSearchProvider[] = [];
  const pushUnique = (p: ImageSearchProvider) => {
    if (!chain.includes(p)) chain.push(p);
  };

  const pref = env.imageSearchProvider;
  if (pref === 'unsplash') {
    if (env.unsplashAccessKey) pushUnique('unsplash');
    if (env.pexelsApiKey) pushUnique('pexels');
    pushUnique('wikimedia');
  } else if (pref === 'pexels') {
    if (env.pexelsApiKey) pushUnique('pexels');
    if (env.unsplashAccessKey) pushUnique('unsplash');
    pushUnique('wikimedia');
  } else if (pref === 'wikimedia') {
    pushUnique('wikimedia');
  } else {
    // auto
    if (env.unsplashAccessKey) pushUnique('unsplash');
    if (env.pexelsApiKey) pushUnique('pexels');
    pushUnique('wikimedia');
  }
  return chain;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 12_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function searchUnsplash(
  query: string,
  count: number,
  orientation?: ImageOrientation,
): Promise<ImageSearchResult[]> {
  const params = new URLSearchParams({
    query,
    per_page: String(Math.min(10, Math.max(count, 4))),
    content_filter: 'high',
  });
  if (orientation) {
    params.set('orientation', orientation);
  }

  const res = await fetchWithTimeout(
    `https://api.unsplash.com/search/photos?${params.toString()}`,
    {
      headers: {
        Authorization: `Client-ID ${env.unsplashAccessKey}`,
        'Accept-Version': 'v1',
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Unsplash API returned HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    results?: Array<{
      urls?: { regular?: string; small?: string };
      width?: number;
      height?: number;
      alt_description?: string | null;
      description?: string | null;
      user?: { name?: string; links?: { html?: string } };
    }>;
  };

  const items = json.results ?? [];
  return items
    .filter((item) => Boolean(item.urls?.regular))
    .slice(0, count)
    .map((item) => ({
      url: item.urls!.regular!,
      thumbUrl: item.urls?.small || item.urls!.regular!,
      alt: (item.alt_description || item.description || query).trim().slice(0, 140),
      width: item.width ?? 1200,
      height: item.height ?? 800,
      author: item.user?.name || 'Unsplash Photographer',
      authorUrl: item.user?.links?.html,
      source: 'unsplash' as const,
    }));
}

async function searchPexels(
  query: string,
  count: number,
  orientation?: ImageOrientation,
): Promise<ImageSearchResult[]> {
  const params = new URLSearchParams({
    query,
    per_page: String(Math.min(10, Math.max(count, 4))),
  });
  if (orientation) {
    params.set('orientation', orientation === 'squarish' ? 'square' : orientation);
  }

  const res = await fetchWithTimeout(`https://api.pexels.com/v1/search?${params.toString()}`, {
    headers: {
      Authorization: env.pexelsApiKey,
    },
  });
  if (!res.ok) {
    throw new Error(`Pexels API returned HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    photos?: Array<{
      src?: { large2x?: string; large?: string; medium?: string };
      width?: number;
      height?: number;
      alt?: string;
      photographer?: string;
      photographer_url?: string;
    }>;
  };

  const photos = json.photos ?? [];
  return photos
    .filter((p) => Boolean(p.src?.large2x || p.src?.large))
    .slice(0, count)
    .map((p) => {
      const mainUrl = p.src!.large2x || p.src!.large!;
      return {
        url: mainUrl,
        thumbUrl: p.src?.medium || mainUrl,
        alt: (p.alt || query).trim().slice(0, 140),
        width: p.width ?? 1200,
        height: p.height ?? 800,
        author: p.photographer || 'Pexels Photographer',
        authorUrl: p.photographer_url,
        source: 'pexels' as const,
      };
    });
}

interface WikimediaPage {
  title?: string;
  index?: number;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    thumbwidth?: number;
    thumbheight?: number;
    width?: number;
    height?: number;
    mime?: string;
    descriptionurl?: string;
    extmetadata?: {
      Artist?: { value?: string };
      ObjectName?: { value?: string };
      ImageDescription?: { value?: string };
    };
  }>;
}

function orientationScore(width: number, height: number, orientation?: ImageOrientation): number {
  if (!width || !height) return 0;
  const ratio = width / height;
  if (!orientation) return ratio >= 0.65 && ratio <= 2.2 ? 10 : 0;
  if (orientation === 'landscape') {
    if (ratio >= 1.2 && ratio <= 2.2) return 30;
    if (ratio >= 1.05) return 15;
    return 0;
  }
  if (orientation === 'portrait') {
    if (ratio <= 0.85 && ratio >= 0.45) return 30;
    if (ratio < 0.98) return 15;
    return 0;
  }
  // squarish
  if (ratio >= 0.8 && ratio <= 1.25) return 30;
  if (ratio >= 0.65 && ratio <= 1.5) return 15;
  return 0;
}

function cleanFileTitle(title: string): string {
  return title
    .replace(/^File:/i, '')
    .replace(/\.[a-zA-Z0-9]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWikimediaPages(query: string, limit: number): Promise<WikimediaPage[]> {
  const baseParams = (includeMetadata: boolean) => {
    const params = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: query,
      gsrlimit: String(limit),
      prop: 'imageinfo',
      iiprop: includeMetadata ? 'url|size|mime|extmetadata' : 'url|size|mime',
      iiurlwidth: '1200',
      format: 'json',
      origin: '*',
    });
    return `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  };

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) {
      await sleep(attempt === 1 ? 500 : attempt === 2 ? 1200 : 2000);
    }
    const includeMetadata = attempt < 2;
    const res = await withWikimediaThrottle(() =>
      fetchWithTimeout(baseParams(includeMetadata), {
        headers: {
          'User-Agent': WIKIMEDIA_USER_AGENT,
          Accept: 'application/json',
        },
      }),
    );
    if (res.status === 429 || res.status >= 500) {
      lastError = new Error(`Wikimedia API HTTP ${res.status}`);
      continue;
    }
    if (!res.ok) {
      throw new Error(`Wikimedia API HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      error?: { code?: string; info?: string };
      query?: { pages?: Record<string, WikimediaPage> };
    };
    if (json.error) {
      lastError = new Error(json.error.info || json.error.code || 'Wikimedia search error');
      if (json.error.code === 'cirrussearch-too-busy-error') {
        continue;
      }
      throw lastError;
    }
    return Object.values(json.query?.pages ?? {});
  }
  throw lastError ?? new Error('Wikimedia Commons search temporarily busy');
}

function rankWikimediaPages(
  pages: WikimediaPage[],
  query: string,
  orientation?: ImageOrientation,
): ImageSearchResult[] {
  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const scored: Array<{ score: number; item: ImageSearchResult }> = [];
  const seenUrls = new Set<string>();

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info || !info.mime || !allowedMimes.has(info.mime)) continue;

    const width = info.width ?? 0;
    const height = info.height ?? 0;
    if (width < 600 || height < 400) continue;

    const title = page.title ?? '';
    if (NON_PHOTO_FILENAME_RE.test(title)) continue;

    const rawImageUrl = info.thumburl || info.url;
    if (!rawImageUrl) continue;
    const imageUrl = cleanWikimediaUrl(rawImageUrl);
    if (seenUrls.has(imageUrl)) continue;
    seenUrls.add(imageUrl);

    const ext = info.extmetadata;
    const altRaw =
      stripHtml(ext?.ObjectName?.value) ||
      stripHtml(ext?.ImageDescription?.value) ||
      cleanFileTitle(title) ||
      query;
    const authorRaw = stripHtml(ext?.Artist?.value) || 'Wikimedia Commons';

    const ratio = width / height;
    if (ratio > 3.2 || ratio < 0.32) continue; // skip extreme panoramas / tall banners

    let score = orientationScore(width, height, orientation);
    if (info.mime === 'image/jpeg') score += 12; // prefer real photography JPEGs
    if (width >= 1000) score += 6;
    if (typeof page.index === 'number') {
      score += Math.max(0, 12 - page.index);
    }

    scored.push({
      score,
      item: {
        url: imageUrl,
        thumbUrl: imageUrl,
        alt: altRaw.slice(0, 140),
        width: info.thumbwidth ?? width,
        height: info.thumbheight ?? height,
        author: authorRaw.slice(0, 80),
        authorUrl: info.descriptionurl,
        source: 'wikimedia',
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}

function simplifyQueryForFallback(query: string): string | null {
  const tokens = query
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length <= 2) return null;
  // Drop generic styling adjectives so Wikimedia finds real photographic subjects
  const stopWords = new Set([
    'minimal',
    'minimalist',
    'modern',
    'aesthetic',
    'clean',
    'luxury',
    'professional',
    'photography',
    'photo',
    'editorial',
    'studio',
    'high',
    'quality',
    'artisan',
    'boutique',
  ]);
  const meaningful = tokens.filter((t) => !stopWords.has(t.toLowerCase()));
  const selected = (meaningful.length >= 1 ? meaningful : tokens).slice(0, 2);
  const next = selected.join(' ');
  return next.toLowerCase() === query.trim().toLowerCase() ? null : next;
}

async function searchWikimedia(
  query: string,
  count: number,
  orientation?: ImageOrientation,
): Promise<ImageSearchResult[]> {
  const pages = await fetchWikimediaPages(query, 24);
  const results = rankWikimediaPages(pages, query, orientation);

  if (results.length < count) {
    const simplified = simplifyQueryForFallback(query);
    if (simplified) {
      const morePages = await fetchWikimediaPages(simplified, 24).catch(() => []);
      const moreResults = rankWikimediaPages(morePages, simplified, orientation);
      const seen = new Set(results.map((r) => r.url));
      for (const item of moreResults) {
        if (!seen.has(item.url)) {
          results.push(item);
          seen.add(item.url);
        }
      }
    }
  }

  return results.slice(0, count);
}

export async function searchStockImages(input: SearchImagesInput): Promise<SearchImagesOutput> {
  const query = input.query.trim();
  const count = Math.min(6, Math.max(1, Math.round(input.count ?? 4)));
  const orientation = input.orientation;
  const chain = resolveProviderChain();
  const primaryProvider = chain[0] ?? getEffectiveImageSearchProvider();

  if (!query) {
    return {
      ok: false,
      provider: primaryProvider,
      query: '',
      images: [],
      error: 'Search query cannot be empty',
    };
  }

  const cacheKey = getCacheKey(primaryProvider, query, count, orientation);
  const cached = getCached(cacheKey);
  if (cached) {
    return cached;
  }

  const errors: string[] = [];

  for (const provider of chain) {
    try {
      let images: ImageSearchResult[] = [];
      if (provider === 'unsplash') {
        images = await searchUnsplash(query, count, orientation);
      } else if (provider === 'pexels') {
        images = await searchPexels(query, count, orientation);
      } else {
        images = await searchWikimedia(query, count, orientation);
      }

      if (images.length > 0) {
        const result: SearchImagesOutput = {
          ok: true,
          provider,
          query,
          images,
        };
        setCached(cacheKey, result);
        logInfo('image_search_succeeded', {
          provider,
          query,
          orientation: orientation ?? 'any',
          count: images.length,
        });
        return result;
      }

      errors.push(`${provider}: no matching photos found`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${provider}: ${msg}`);
      logInfo('image_search_provider_fallback', {
        provider,
        query,
        error: msg,
      });
    }
  }

  return {
    ok: false,
    provider: primaryProvider,
    query,
    images: [],
    error: errors.join(' | ') || 'No images found',
  };
}
