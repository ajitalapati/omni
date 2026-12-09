import { Readability } from '@mozilla/readability';
import {
  type ExtractionReason,
  OMNI_LIMITS,
  PDF_MAGIC_HEADER,
  canonicalizeUrl,
} from '@omni/shared';
import { parseHTML } from 'linkedom';
import {
  type ProcessedArticleContent,
  sanitizeAndAnnotateHtml,
} from './sanitize.js';

const MIN_EXTRACTED_TEXT_CHARS = 200;

const BOT_OR_PAYWALL_PATTERNS = [
  /just a moment\.\.\./i,
  /checking your browser before accessing/i,
  /attention required!\s*\|\s*cloudflare/i,
  /cf-browser-verification/i,
  /please verify you are a human/i,
  /verify you are human/i,
  /access denied\s*\|\s*cloudflare/i,
  /enable cookies and reload/i,
  /subscribe to continue reading/i,
  /already a subscriber\?/i,
];

const JS_REQUIRED_PATTERNS = [
  /you need to enable javascript to run this app/i,
  /enable javascript and cookies to continue/i,
  /please enable javascript to view/i,
  /javascript is required to view this page/i,
  /this site requires javascript/i,
];

export interface ArticleExtractSuccess {
  ok: true;
  title: string;
  author?: string;
  siteName?: string;
  excerpt?: string;
  canonicalUrl?: string;
  content: ProcessedArticleContent;
}

export interface ArticleExtractFallback {
  ok: false;
  reason: ExtractionReason;
  title?: string;
  siteName?: string;
  excerpt?: string;
  canonicalUrl?: string;
}

export type ArticleExtractResult =
  | ArticleExtractSuccess
  | ArticleExtractFallback;

export function isPdfMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC_HEADER.length) return false;
  for (let i = 0; i < PDF_MAGIC_HEADER.length; i += 1) {
    if (bytes[i] !== PDF_MAGIC_HEADER.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function truncate(
  value: string | null | undefined,
  max: number,
): string | undefined {
  const trimmed = value?.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

type LinkedomDocument = ReturnType<typeof parseHTML>['document'];

interface AttrElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

function getMetaContent(
  document: LinkedomDocument,
  selectors: readonly string[],
): string | undefined {
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    const content = el?.getAttribute('content')?.trim();
    if (content) return content;
  }
  return undefined;
}

function resolveRelativeUrls(document: LinkedomDocument, baseUrl: string): void {
  const anchors = Array.from(
    document.querySelectorAll('a[href]') as Iterable<AttrElement>,
  );
  for (const anchor of anchors) {
    const href = anchor.getAttribute('href');
    if (!href) continue;
    try {
      const resolved = new URL(href, baseUrl);
      if (
        resolved.protocol === 'http:' ||
        resolved.protocol === 'https:' ||
        resolved.protocol === 'mailto:'
      ) {
        anchor.setAttribute('href', resolved.toString());
      }
    } catch {
      // Leave invalid URLs to be stripped by sanitizer.
    }
  }

  const images = Array.from(
    document.querySelectorAll('img') as Iterable<AttrElement>,
  );
  for (const img of images) {
    const rawSrc =
      img.getAttribute('src') ??
      img.getAttribute('data-src') ??
      img.getAttribute('data-original');
    if (!rawSrc) continue;
    try {
      const resolved = new URL(rawSrc, baseUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        img.setAttribute('src', resolved.toString());
      }
    } catch {
      // Leave invalid URLs to be stripped by sanitizer.
    }
  }
}

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export async function extractArticleFromHtml(
  rawHtml: string,
  finalUrl: string,
): Promise<ArticleExtractResult> {
  const { document } = parseHTML(rawHtml);

  const fallbackHostname = (() => {
    try {
      return new URL(finalUrl).hostname.replace(/^www\./, '');
    } catch {
      return undefined;
    }
  })();

  const ogTitle = getMetaContent(document, [
    'meta[property="og:title"]',
    'meta[name="twitter:title"]',
  ]);
  const docTitle = truncate(document.title, OMNI_LIMITS.MAX_TITLE_LENGTH);
  const ogSiteName = getMetaContent(document, [
    'meta[property="og:site_name"]',
  ]);
  const ogDescription = getMetaContent(document, [
    'meta[property="og:description"]',
    'meta[name="description"]',
  ]);
  const metaAuthor = getMetaContent(document, [
    'meta[name="author"]',
    'meta[property="article:author"]',
  ]);

  const canonicalHref = document
    .querySelector('link[rel="canonical"]')
    ?.getAttribute('href')
    ?.trim();

  let resolvedCanonical: string | undefined;
  if (canonicalHref) {
    try {
      resolvedCanonical = canonicalizeUrl(
        new URL(canonicalHref, finalUrl).toString(),
      );
    } catch {
      resolvedCanonical = undefined;
    }
  }

  const scrapedTitle = truncate(
    ogTitle ?? docTitle ?? fallbackHostname,
    OMNI_LIMITS.MAX_TITLE_LENGTH,
  );
  const scrapedSiteName = truncate(ogSiteName ?? fallbackHostname, 256);
  const scrapedExcerpt = truncate(ogDescription, 1000);

  const fullTextSample = `${docTitle ?? ''}\n${document.body?.textContent ?? ''}`;
  const isBotBlocked = matchesAny(fullTextSample, BOT_OR_PAYWALL_PATTERNS);
  const isJsWall = matchesAny(fullTextSample, JS_REQUIRED_PATTERNS);

  resolveRelativeUrls(document, finalUrl);

  let parsed: ReturnType<Readability['parse']> = null;
  try {
    const reader = new Readability(document);
    parsed = reader.parse();
  } catch {
    parsed = null;
  }

  if (!parsed || !parsed.content) {
    return {
      ok: false,
      reason: isBotBlocked
        ? 'PAYWALL_OR_BOT_BLOCK'
        : isJsWall
          ? 'JS_REQUIRED'
          : 'UNREADABLE',
      title: scrapedTitle,
      siteName: scrapedSiteName,
      excerpt: scrapedExcerpt,
      canonicalUrl: resolvedCanonical,
    };
  }

  const processed = await sanitizeAndAnnotateHtml(parsed.content);
  if (processed.text.length < MIN_EXTRACTED_TEXT_CHARS) {
    return {
      ok: false,
      reason: isBotBlocked
        ? 'PAYWALL_OR_BOT_BLOCK'
        : isJsWall
          ? 'JS_REQUIRED'
          : 'UNREADABLE',
      title:
        truncate(parsed.title, OMNI_LIMITS.MAX_TITLE_LENGTH) ?? scrapedTitle,
      siteName: truncate(parsed.siteName, 256) ?? scrapedSiteName,
      excerpt: truncate(parsed.excerpt, 1000) ?? scrapedExcerpt,
      canonicalUrl: resolvedCanonical,
    };
  }

  const finalTitle =
    truncate(parsed.title, OMNI_LIMITS.MAX_TITLE_LENGTH) ??
    scrapedTitle ??
    finalUrl;
  const finalExcerpt =
    truncate(parsed.excerpt, 1000) ??
    scrapedExcerpt ??
    truncate(processed.text, 280);

  return {
    ok: true,
    title: finalTitle,
    author: truncate(parsed.byline ?? metaAuthor, 256),
    siteName: truncate(parsed.siteName, 256) ?? scrapedSiteName,
    excerpt: finalExcerpt,
    canonicalUrl: resolvedCanonical,
    content: processed,
  };
}
