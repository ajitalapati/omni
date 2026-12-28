import { OMNI_LIMITS, type XStatusRef } from '@omni/shared';
import type { ArticleExtractSuccess } from './article.js';
import {
  escapeHtml,
  markdownToHtml,
  sanitizeAndAnnotateHtml,
} from './sanitize.js';
import type { SafeFetchOptions, SafeFetchResult } from './ssrf.js';

export const FXTWITTER_STATUS_ENDPOINT = 'https://api.fxtwitter.com/2/status/';
/** Leaves headroom in the 30s Lambda budget for the generic fallback fetch. */
export const X_FETCH_TIMEOUT_MS = 8_000;
const X_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_ARTICLE_BLOCKS = 5_000;
const MAX_RANGES_PER_BLOCK = 500;
const MAX_MEDIA_PER_POST = 20;
const POST_TITLE_LENGTH = 90;

type Json = Record<string, unknown>;
type Fetcher = (
  url: string,
  options?: SafeFetchOptions,
) => Promise<SafeFetchResult>;

export type XExtractResult =
  | { ok: true; article: ArticleExtractSuccess }
  | { ok: false; error: string };

function obj(value: unknown): Json | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function int(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function numericId(value: unknown): string | undefined {
  return typeof value === 'string' && /^\d{1,25}$/.test(value)
    ? value
    : undefined;
}

function httpUrl(value: unknown, httpsOnly = false): string | undefined {
  const raw = str(value);
  if (!raw || raw.length > OMNI_LIMITS.MAX_URL_LENGTH) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') return parsed.toString();
    if (!httpsOnly && parsed.protocol === 'http:') return parsed.toString();
  } catch {
    // Drop malformed URLs.
  }
  return undefined;
}

function truncate(value: string | undefined, max: number): string | undefined {
  const clean = value?.replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '');
  return `${cut.trimEnd()}…`;
}

function anchor(href: string, innerHtml: string): string {
  return `<a href="${escapeHtml(href)}">${innerHtml}</a>`;
}

function image(
  src: unknown,
  width: unknown,
  height: unknown,
  alt: unknown = '',
): string {
  const url = httpUrl(src, true);
  if (!url) return '';
  const w = int(width);
  const h = int(height);
  const size = w && h ? ` width="${w}" height="${h}"` : '';
  const altText = typeof alt === 'string' ? alt : '';
  return `<img src="${escapeHtml(url)}"${size} alt="${escapeHtml(altText)}" />`;
}

function figure(inner: string, captionHtml = ''): string {
  if (!inner) return captionHtml ? `<p>${captionHtml}</p>` : '';
  const caption = captionHtml ? `<figcaption>${captionHtml}</figcaption>` : '';
  return `<figure>${inner}${caption}</figure>`;
}

function videoFigure(thumb: string, href: string, caption = ''): string {
  const label = anchor(href, 'Watch video');
  const captionHtml = caption ? `${caption} · ${label}` : label;
  return thumb
    ? figure(anchor(href, thumb), captionHtml)
    : `<p>${captionHtml}</p>`;
}

// ---------------------------------------------------------------------------
// Inline rich text. X indexes offsets by Unicode code point.

interface Span {
  start: number;
  end: number;
  tag?: string;
  href?: string;
  /** Replaces the whole span's text (used for expanded t.co links). */
  replacement?: string;
}

const STYLE_TAGS = new Map([
  ['bold', 'strong'],
  ['italic', 'em'],
  ['strikethrough', 's'],
  ['code', 'code'],
]);

function styleTag(style: unknown): string | undefined {
  return typeof style === 'string'
    ? STYLE_TAGS.get(style.toLowerCase())
    : undefined;
}

function renderInline(
  chars: readonly string[],
  spans: readonly Span[],
  from = 0,
  to = chars.length,
  decode: (text: string) => string = (text) => text,
): string {
  const active = spans.filter((span) => span.end > from && span.start < to);
  const cuts = new Set<number>([from, to]);
  for (const span of active) {
    cuts.add(Math.max(from, span.start));
    cuts.add(Math.min(to, span.end));
  }
  const points = [...cuts].sort((a, b) => a - b);

  const out: string[] = [];
  let openHref: string | undefined;
  let buffer = '';
  const flush = () => {
    if (buffer) out.push(openHref ? anchor(openHref, buffer) : buffer);
    buffer = '';
  };

  for (let i = 0; i < points.length - 1; i += 1) {
    const start = points[i]!;
    const end = points[i + 1]!;
    const covering = active.filter(
      (span) => span.start <= start && start < span.end,
    );
    const replaced = covering.find((span) => span.replacement !== undefined);
    let text: string;
    if (replaced) {
      text =
        start === Math.max(from, replaced.start) ? replaced.replacement! : '';
    } else {
      text = decode(chars.slice(start, end).join(''));
    }
    if (!text) continue;

    let html = escapeHtml(text).replace(/\r?\n/g, '<br />');
    const tags = new Set(
      covering.flatMap((span) => (span.tag ? [span.tag] : [])),
    );
    for (const tag of tags) html = `<${tag}>${html}</${tag}>`;

    const href = (replaced ?? covering.find((span) => span.href))?.href;
    if (href !== openHref) {
      flush();
      openHref = href;
    }
    buffer += html;
  }
  flush();
  return out.join('');
}

// ---------------------------------------------------------------------------
// X Articles (Draft.js content state)

interface Entity {
  type: string;
  data: Json;
}

const HEADING_TAGS = new Map([
  ['header-one', 'h2'],
  ['header-two', 'h2'],
  ['header-three', 'h3'],
  ['header-four', 'h4'],
  ['header-five', 'h5'],
  ['header-six', 'h6'],
]);

function readEntities(raw: unknown): Map<number, Entity> {
  const entities = new Map<number, Entity>();
  const add = (key: unknown, value: unknown) => {
    const index =
      typeof key === 'number'
        ? key
        : typeof key === 'string' && /^\d+$/.test(key)
          ? Number(key)
          : NaN;
    const entity = obj(value);
    const type = str(entity?.type);
    if (!Number.isInteger(index) || !entity || !type) return;
    entities.set(index, { type, data: obj(entity.data) ?? {} });
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) add(obj(entry)?.key, obj(entry)?.value);
  } else {
    for (const [key, value] of Object.entries(obj(raw) ?? {})) add(key, value);
  }
  return entities;
}

function articleMediaFigure(
  media: Json | undefined,
  postUrl: string,
  caption = '',
): string {
  const info = obj(media?.media_info);
  if (info?.__typename === 'ApiVideo' || info?.__typename === 'ApiGif') {
    const size = obj(info.original_info);
    const thumb = image(
      info.media_url_https,
      size?.width,
      size?.height,
      info.ext_alt_text,
    );
    return videoFigure(thumb, postUrl, caption);
  }
  const img = info
    ? image(info.original_img_url, info.original_img_width, info.original_img_height)
    : '';
  return figure(img, caption);
}

function captionHtml(value: unknown): string {
  const caption = str(value)?.trim();
  if (!caption) return '';
  const url = /^https?:\/\/\S+$/.test(caption) ? httpUrl(caption) : undefined;
  return url ? anchor(url, escapeHtml(caption)) : escapeHtml(caption);
}

function renderAtomic(
  entity: Entity,
  media: Map<string, Json>,
  postUrl: string,
): string {
  const { data } = entity;
  switch (entity.type) {
    case 'MEDIA': {
      const caption = captionHtml(data.caption);
      const items = arr(data.mediaItems)
        .slice(0, MAX_MEDIA_PER_POST)
        .flatMap((item) => {
          const id = numericId(obj(item)?.mediaId);
          const found = id ? media.get(id) : undefined;
          return found ? [found] : [];
        });
      if (items.length === 0) return figure('', caption);
      return items
        .map((item, index) =>
          articleMediaFigure(
            item,
            postUrl,
            index === items.length - 1 ? caption : '',
          ),
        )
        .filter(Boolean)
        .join('\n');
    }
    case 'TWEET': {
      const id = numericId(data.tweetId);
      return id
        ? `<blockquote><p>${anchor(`https://x.com/i/status/${id}`, 'View embedded post on X')}</p></blockquote>`
        : '';
    }
    case 'DIVIDER':
      return '<hr />';
    case 'MARKDOWN': {
      const markdown = str(data.markdown);
      return markdown ? markdownToHtml(markdown) : '';
    }
    default:
      return '';
  }
}

function renderArticleBody(article: Json, postUrl: string): string | undefined {
  const content = obj(article.content);
  const blocks = arr(content?.blocks).slice(0, MAX_ARTICLE_BLOCKS);
  if (blocks.length === 0) return undefined;

  const entities = readEntities(content?.entityMap);
  const media = new Map<string, Json>();
  for (const entry of arr(article.media_entities)) {
    const item = obj(entry);
    const id = numericId(item?.media_id);
    if (item && id) media.set(id, item);
  }

  const parts: string[] = [];
  let list: 'ul' | 'ol' | undefined;
  let hasText = false;
  const closeList = () => {
    if (list) parts.push(`</${list}>`);
    list = undefined;
  };

  for (const raw of blocks) {
    const block = obj(raw);
    if (!block) continue;
    const type = typeof block.type === 'string' ? block.type : 'unstyled';
    const entityRanges = arr(block.entityRanges)
      .slice(0, MAX_RANGES_PER_BLOCK)
      .flatMap((range) => {
        const r = obj(range);
        const key = int(r?.key);
        const entity = key === undefined ? undefined : entities.get(key);
        return r && entity ? [{ r, entity }] : [];
      });

    if (type === 'atomic') {
      closeList();
      for (const { entity } of entityRanges) {
        const html = renderAtomic(entity, media, postUrl);
        if (html) parts.push(html);
      }
      continue;
    }

    const text = str(block.text);
    if (!text) continue;
    hasText = true;
    const chars = Array.from(text);
    const spans: Span[] = [];
    const push = (range: Json, extra: Partial<Span>) => {
      const offset = int(range.offset);
      const length = int(range.length);
      if (offset === undefined || length === undefined) return;
      const end = Math.min(offset + length, chars.length);
      if (end > offset) spans.push({ start: offset, end, ...extra });
    };
    for (const range of arr(block.inlineStyleRanges).slice(
      0,
      MAX_RANGES_PER_BLOCK,
    )) {
      const r = obj(range);
      const tag = styleTag(r?.style);
      if (r && tag) push(r, { tag });
    }
    for (const { r, entity } of entityRanges) {
      if (entity.type !== 'LINK') continue;
      const href = httpUrl(entity.data.url);
      if (href) push(r, { href });
    }

    const listType =
      type === 'unordered-list-item'
        ? 'ul'
        : type === 'ordered-list-item'
          ? 'ol'
          : undefined;
    if (listType !== list) {
      closeList();
      if (listType) {
        parts.push(`<${listType}>`);
        list = listType;
      }
    }

    if (type === 'code-block') {
      parts.push(`<pre><code>${escapeHtml(text)}</code></pre>`);
      continue;
    }
    const inner = renderInline(chars, spans);
    if (listType) {
      parts.push(`<li>${inner}</li>`);
    } else if (type === 'blockquote') {
      parts.push(`<blockquote><p>${inner}</p></blockquote>`);
    } else {
      const tag = HEADING_TAGS.get(type) ?? 'p';
      parts.push(`<${tag}>${inner}</${tag}>`);
    }
  }
  closeList();
  if (!hasText) return undefined;

  const cover = articleMediaFigure(obj(article.cover_media), postUrl);
  return [cover, ...parts].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------
// Regular and long (note) posts

const HTML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>' };

const decodeEntities = (text: string) =>
  text.replace(/&(amp|lt|gt);/g, (_, name: string) => HTML_ENTITIES[name]!);

function facetSpan(facet: Json, chars: readonly string[]): Span | undefined {
  const [a, b] = arr(facet.indices);
  const start = int(a);
  const end = int(b);
  if (
    start === undefined ||
    end === undefined ||
    end <= start ||
    end > chars.length
  ) {
    return undefined;
  }
  const type = typeof facet.type === 'string' ? facet.type : '';
  const tag = styleTag(type);
  if (tag) return { start, end, tag };

  const slice = chars.slice(start, end).join('');
  const original = str(facet.original);
  switch (type) {
    case 'url': {
      const href = httpUrl(facet.replacement) ?? httpUrl(original);
      if (!href || !original || slice !== original) return undefined;
      return { start, end, href, replacement: str(facet.display) ?? href };
    }
    case 'media':
      // Note posts can carry stale media offsets, so only hide exact matches.
      return original && slice === original
        ? { start, end, replacement: '' }
        : undefined;
    case 'mention': {
      const handle = slice.slice(1);
      return slice.startsWith('@') && /^[A-Za-z0-9_]{1,15}$/.test(handle)
        ? { start, end, href: `https://x.com/${handle}` }
        : undefined;
    }
    case 'hashtag':
      return slice.startsWith('#') && slice.length > 1
        ? {
            start,
            end,
            href: `https://x.com/hashtag/${encodeURIComponent(slice.slice(1))}`,
          }
        : undefined;
    default:
      return undefined;
  }
}

function renderPostText(status: Json): { html: string; plain: string } {
  const raw = obj(status.raw_text);
  const text = typeof status.text === 'string' ? status.text : undefined;
  // FxTwitter blanks `text` for posts whose only content is a hidden link.
  if (text !== undefined && !text.trim()) return { html: '', plain: '' };

  const rawText = str(raw?.text);

  const source = rawText ?? text ?? '';
  const chars = Array.from(source);
  const spans = rawText
    ? arr(raw?.facets)
        .slice(0, MAX_RANGES_PER_BLOCK)
        .flatMap((facet) => {
          const f = obj(facet);
          const span = f ? facetSpan(f, chars) : undefined;
          return span ? [span] : [];
        })
    : [];
  const decode = rawText ? decodeEntities : (value: string) => value;

  const paragraphs: string[] = [];
  const emit = (start: number, end: number) => {
    let from = start;
    let to = end;
    while (from < to && /\s/.test(chars[from]!)) from += 1;
    while (to > from && /\s/.test(chars[to - 1]!)) to -= 1;
    if (to <= from) return;
    const html = renderInline(chars, spans, from, to, decode).trim();
    if (html) paragraphs.push(`<p>${html}</p>`);
  };

  let paraStart = 0;
  for (let i = 0; i < chars.length; i += 1) {
    if (chars[i] !== '\n') continue;
    let j = i + 1;
    while (j < chars.length && /[ \t\r]/.test(chars[j]!)) j += 1;
    if (chars[j] === '\n') {
      emit(paraStart, i);
      paraStart = j + 1;
      i = j;
    }
  }
  emit(paraStart, chars.length);

  return { html: paragraphs.join('\n'), plain: text ?? decode(source) };
}

function renderPostMedia(status: Json, postUrl: string): string[] {
  const media = obj(status.media);
  if (!media) return [];
  const all = arr(media.all);
  const items =
    all.length > 0 ? all : [...arr(media.photos), ...arr(media.videos)];
  const out: string[] = [];
  for (const entry of items.slice(0, MAX_MEDIA_PER_POST)) {
    const item = obj(entry);
    if (!item) continue;
    const isVideo =
      item.type === 'video' || (item.type === 'gif' && 'thumbnail_url' in item);
    const html = isVideo
      ? videoFigure(image(item.thumbnail_url, item.width, item.height), postUrl)
      : figure(image(item.url, item.width, item.height, item.altText));
    if (html) out.push(html);
  }
  const external = obj(media.external);
  const externalUrl = httpUrl(external?.url);
  if (external && externalUrl) {
    const thumb = image(external.thumbnail_url, external.width, external.height);
    out.push(videoFigure(thumb, externalUrl));
  }
  return out;
}

function renderPoll(status: Json): string {
  const choices = arr(obj(status.poll)?.choices)
    .slice(0, 10)
    .flatMap((choice) => {
      const c = obj(choice);
      const label = str(c?.label);
      if (!label) return [];
      const pct =
        typeof c?.percentage === 'number' && Number.isFinite(c.percentage)
          ? ` (${Math.round(c.percentage)}%)`
          : '';
      return [`<li>${escapeHtml(label)}${pct}</li>`];
    });
  return choices.length ? `<ul>${choices.join('')}</ul>` : '';
}

interface Author {
  name?: string;
  handle?: string;
  label?: string;
}

function readAuthor(status: Json): Author {
  const author = obj(status.author);
  const name = truncate(str(author?.name), 120);
  const rawHandle = str(author?.screen_name);
  const handle =
    rawHandle && /^[A-Za-z0-9_]{1,15}$/.test(rawHandle) ? rawHandle : undefined;
  const label =
    name && handle
      ? `${name} (@${handle})`
      : (name ?? (handle ? `@${handle}` : undefined));
  return { name, handle, label };
}

function statusUrl(status: Json): string | undefined {
  const id = numericId(status.id);
  if (!id) return undefined;
  return `https://x.com/${readAuthor(status).handle ?? 'i'}/status/${id}`;
}

function renderQuote(status: Json): string {
  const quote = obj(status.quote);
  const url = quote ? statusUrl(quote) : undefined;
  if (!quote || !url) return '';
  if (quote.type !== 'status') {
    return `<blockquote><p>${anchor(url, 'Quoted post is unavailable')}</p></blockquote>`;
  }
  const author = readAuthor(quote).label ?? 'Quoted post';
  const articleTitle = str(obj(quote.article)?.title);
  const body = articleTitle
    ? `<p>${escapeHtml(articleTitle.trim())}</p>`
    : renderPostText(quote).html;
  return [
    `<blockquote><p><strong>${anchor(url, escapeHtml(author))}</strong></p>`,
    body,
    ...renderPostMedia(quote, url),
    '</blockquote>',
  ]
    .filter(Boolean)
    .join('\n');
}

function postTitle(plain: string, author: Author): string {
  const firstLine = plain
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .find((line) => line && !/^https?:\/\/\S+$/.test(line));
  if (!firstLine) {
    const who = author.name ?? (author.handle ? `@${author.handle}` : 'Post');
    return `${who} on X`;
  }
  if (firstLine.length <= POST_TITLE_LENGTH) return firstLine;
  const cut = firstLine
    .slice(0, POST_TITLE_LENGTH - 1)
    .replace(/[\uD800-\uDBFF]$/, '');
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// ---------------------------------------------------------------------------

export async function renderXStatus(
  payload: unknown,
  ref: XStatusRef,
): Promise<XExtractResult> {
  const root = obj(payload);
  if (!root) return { ok: false, error: 'invalid_payload' };
  if (root.code !== 200) {
    return { ok: false, error: `api_code_${int(root.code) ?? 'unknown'}` };
  }

  const status = obj(root.status);
  if (!status || status.type !== 'status') {
    return { ok: false, error: 'status_unavailable' };
  }
  if (status.id !== ref.id) return { ok: false, error: 'status_id_mismatch' };

  const author = readAuthor(status);
  const postUrl = statusUrl(status) ?? ref.canonicalUrl;
  const article = obj(status.article);

  let title: string;
  let html: string;
  let excerpt: string | undefined;

  if (article) {
    const body = renderArticleBody(article, postUrl);
    if (!body) return { ok: false, error: 'article_body_missing' };
    title =
      truncate(str(article.title), OMNI_LIMITS.MAX_TITLE_LENGTH) ??
      postTitle('', author);
    excerpt = truncate(str(article.preview_text), 1000);
    html = body;
  } else {
    const text = renderPostText(status);
    const media = renderPostMedia(status, postUrl);
    const quote = renderQuote(status);
    if (!text.html && media.length === 0 && !quote) {
      return { ok: false, error: 'empty_post' };
    }
    title = postTitle(text.plain, author);
    const lead = text.html || `<p>${anchor(postUrl, 'View post on X')}</p>`;
    html = [lead, renderPoll(status), ...media, quote]
      .filter(Boolean)
      .join('\n');
  }

  const content = await sanitizeAndAnnotateHtml(html);
  if (!content.text) return { ok: false, error: 'empty_content' };

  return {
    ok: true,
    article: {
      ok: true,
      title,
      author: truncate(author.label, 256),
      siteName: 'X',
      excerpt: excerpt ?? truncate(content.text, 280),
      canonicalUrl: ref.canonicalUrl,
      content,
    },
  };
}

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches and renders an X post. Never throws; callers fall back on failure. */
export async function extractXPost(
  ref: XStatusRef,
  fetcher: Fetcher,
  options: SafeFetchOptions = {},
): Promise<XExtractResult> {
  const timeoutMs = Math.min(
    options.timeoutMs ?? X_FETCH_TIMEOUT_MS,
    X_FETCH_TIMEOUT_MS,
  );
  const maxBytes = Math.min(
    options.maxBytes ?? X_MAX_RESPONSE_BYTES,
    X_MAX_RESPONSE_BYTES,
  );
  try {
    const response = await withDeadline(
      fetcher(`${FXTWITTER_STATUS_ENDPOINT}${ref.id}`, {
        ...options,
        timeoutMs,
        maxBytes,
        maxRedirects: Math.min(options.maxRedirects ?? 2, 2),
      }),
      timeoutMs,
    );
    if (response.status !== 200) {
      return { ok: false, error: `http_${response.status}` };
    }
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder('utf-8').decode(response.body));
    } catch {
      return { ok: false, error: 'invalid_json' };
    }
    return await renderXStatus(payload, ref);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
