import {
  hashCanonicalUrl,
  s3ArticleHtmlKey,
  s3ArticleTextKey,
  s3OriginalPdfKey,
} from '@omni/shared';
import { describe, expect, it } from 'vitest';
import { type SafeFetchResult, SsrfBlockedError } from '../src/extract/ssrf.js';
import { FXTWITTER_STATUS_ENDPOINT } from '../src/extract/x-post.js';
import { createUrlIngestHandler } from '../src/handlers/url-ingest.js';
import { createTestDeps, makeSqsEvent } from './helpers/fakes.js';
import { loadXFixture } from './helpers/x-fixtures.js';

describe('url-ingest worker handler', () => {
  it('extracts HTML articles, writes sanitized HTML + text to S3, and marks item READY', async () => {
    const { repo, contentStore } = createTestDeps(
      () => '2026-05-01T12:00:00.000Z',
    );
    const { item } = await repo.createUrlItem('user-1', {
      sourceUrl: 'https://blog.example.com/offline-readers',
      canonicalUrl: 'https://blog.example.com/offline-readers',
      urlHash: 'a'.repeat(64),
      title: 'blog.example.com',
    });

    const paragraph =
      'Building a personal reading archive requires reliable offline storage, deterministic sync cursors, and strict HTML sanitization. ';
    const html = `<!doctype html>
      <html>
        <head><title>Offline Reading Done Right</title></head>
        <body>
          <article>
            <h1>Offline Reading Done Right</h1>
            <script>alert('bad')</script>
            <p>${paragraph.repeat(8)}</p>
            <p>${paragraph.repeat(8)}</p>
          </article>
        </body>
      </html>`;

    const handler = createUrlIngestHandler(() => ({
      repo,
      contentStore,
      now: () => '2026-05-01T12:01:00.000Z',
      fetchUrl: async () => ({
        finalUrl: 'https://blog.example.com/offline-readers',
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: new TextEncoder().encode(html),
      }),
    }));

    const res = await handler(
      makeSqsEvent([
        {
          userId: 'user-1',
          itemId: item.id,
          url: 'https://blog.example.com/offline-readers',
          requestedAt: '2026-05-01T12:00:00.000Z',
          reason: 'INITIAL',
        },
      ]),
    );

    expect(res.batchItemFailures).toEqual([]);
    const updated = await repo.getItem('user-1', item.id);
    expect(updated?.extractionStatus).toBe('READY');
    expect(updated?.title).toBe('Offline Reading Done Right');
    expect(updated?.contentS3Key).toBe(s3ArticleHtmlKey('user-1', item.id));
    expect(updated?.wordCount).toBeGreaterThan(100);
    const savedHtml = await contentStore.getObjectText(
      s3ArticleHtmlKey('user-1', item.id),
    );
    expect(savedHtml).not.toContain('<script');
    expect(savedHtml).toContain('reliable offline storage');
  });

  it('converts direct PDF URLs into PDF items and stores original PDF bytes in S3', async () => {
    const { repo, contentStore } = createTestDeps();
    const { item } = await repo.createUrlItem('user-1', {
      sourceUrl: 'https://arxiv.org/pdf/2401.00001.pdf',
      canonicalUrl: 'https://arxiv.org/pdf/2401.00001.pdf',
      urlHash: 'b'.repeat(64),
      title: 'arxiv.org',
    });

    const pdfBytes = new TextEncoder().encode('%PDF-1.7\n%mock pdf content\n');
    const handler = createUrlIngestHandler(() => ({
      repo,
      contentStore,
      fetchUrl: async () => ({
        finalUrl: 'https://arxiv.org/pdf/2401.00001.pdf',
        status: 200,
        contentType: 'application/pdf',
        body: pdfBytes,
      }),
    }));

    await handler(
      makeSqsEvent([
        {
          userId: 'user-1',
          itemId: item.id,
          url: 'https://arxiv.org/pdf/2401.00001.pdf',
          requestedAt: '2026-05-01T12:00:00.000Z',
          reason: 'INITIAL',
        },
      ]),
    );

    const updated = await repo.getItem('user-1', item.id);
    expect(updated?.type).toBe('PDF');
    expect(updated?.extractionStatus).toBe('READY');
    expect(updated?.pdfS3Key).toBe(s3OriginalPdfKey('user-1', item.id));
    expect(updated?.fileSizeBytes).toBe(pdfBytes.byteLength);
  });

  it('marks 403/429 responses as FALLBACK with PAYWALL_OR_BOT_BLOCK and SSRF errors as FETCH_FAILED', async () => {
    const { repo, contentStore } = createTestDeps();
    const { item: paywallItem } = await repo.createUrlItem('user-1', {
      sourceUrl: 'https://news.example.com/paywall',
      canonicalUrl: 'https://news.example.com/paywall',
      urlHash: 'c'.repeat(64),
      title: 'Paywalled Story',
    });
    const { item: ssrfItem } = await repo.createUrlItem('user-1', {
      sourceUrl: 'https://internal.example.com/secret',
      canonicalUrl: 'https://internal.example.com/secret',
      urlHash: 'd'.repeat(64),
      title: 'Internal',
    });

    const handler = createUrlIngestHandler(() => ({
      repo,
      contentStore,
      fetchUrl: async (url) => {
        if (url.includes('paywall')) {
          return {
            finalUrl: url,
            status: 403,
            contentType: 'text/html',
            body: new Uint8Array(),
          };
        }
        throw new SsrfBlockedError('Blocked IP');
      },
    }));

    const res = await handler(
      makeSqsEvent([
        {
          userId: 'user-1',
          itemId: paywallItem.id,
          url: 'https://news.example.com/paywall',
          requestedAt: '2026-05-01T12:00:00.000Z',
          reason: 'INITIAL',
        },
        {
          userId: 'user-1',
          itemId: ssrfItem.id,
          url: 'https://internal.example.com/secret',
          requestedAt: '2026-05-01T12:00:00.000Z',
          reason: 'INITIAL',
        },
      ]),
    );

    expect(res.batchItemFailures).toEqual([]);
    expect((await repo.getItem('user-1', paywallItem.id))?.extractionStatus).toBe(
      'FALLBACK',
    );
    expect((await repo.getItem('user-1', paywallItem.id))?.extractionReason).toBe(
      'PAYWALL_OR_BOT_BLOCK',
    );
    expect((await repo.getItem('user-1', ssrfItem.id))?.extractionStatus).toBe(
      'FALLBACK',
    );
    expect((await repo.getItem('user-1', ssrfItem.id))?.extractionReason).toBe(
      'FETCH_FAILED',
    );
  });
});

describe('url-ingest X posts', () => {
  const response = (url: string, body: string, status = 200, contentType = 'application/json'): SafeFetchResult => ({
    finalUrl: url,
    status,
    contentType,
    body: new TextEncoder().encode(body),
  });
  const xShell = (url: string) =>
    response(url, '<!doctype html><html><head><title>X</title></head><body><div id="react-root"></div></body></html>', 200, 'text/html');

  async function ingest(
    sourceUrl: string,
    fetchUrl: (url: string) => Promise<SafeFetchResult>,
    timeoutMs?: number,
  ) {
    const { repo, contentStore } = createTestDeps();
    const { canonicalUrl, urlHash } = await hashCanonicalUrl(sourceUrl);
    const { item } = await repo.createUrlItem('user-1', {
      sourceUrl,
      canonicalUrl,
      urlHash,
      title: 'x.com',
    });
    const calls: string[] = [];
    const handler = createUrlIngestHandler(() => ({
      repo,
      contentStore,
      fetchOptions: timeoutMs ? { timeoutMs } : undefined,
      fetchUrl: async (url) => {
        calls.push(url);
        return fetchUrl(url);
      },
    }));
    const res = await handler(
      makeSqsEvent([
        {
          userId: 'user-1',
          itemId: item.id,
          url: canonicalUrl,
          requestedAt: '2026-05-01T12:00:00.000Z',
          reason: 'INITIAL',
        },
      ]),
    );
    expect(res.batchItemFailures).toEqual([]);
    return { item: await repo.getItem('user-1', item.id), contentStore, calls, canonicalUrl };
  }

  it('stores an X Article and keeps the canonical URL used for deduplication', async () => {
    const { item, contentStore, calls, canonicalUrl } = await ingest(
      'https://twitter.com/AdaWrites/status/1900000000000000001?s=46&t=abc',
      async (url) => response(url, JSON.stringify(loadXFixture('x-article'))),
    );
    expect(calls).toEqual([`${FXTWITTER_STATUS_ENDPOINT}1900000000000000001`]);
    expect(item?.extractionStatus).toBe('READY');
    expect(item?.title).toBe('Notes on Reading Tools');
    expect(item?.author).toBe('Ada Writes (@AdaWrites)');
    expect(item?.siteName).toBe('X');
    expect(item?.canonicalUrl).toBe(canonicalUrl);
    const html = await contentStore.getObjectText(s3ArticleHtmlKey('user-1', item!.id));
    expect(html).toContain('data-omni-block="0"');
    const text = await contentStore.getObjectText(s3ArticleTextKey('user-1', item!.id));
    expect(text).toContain('Why it matters');
  });

  it('stores a long note tweet', async () => {
    const { item } = await ingest(
      'https://x.com/grace_h/status/1900000000000000002',
      async (url) => response(url, JSON.stringify(loadXFixture('x-note-tweet'))),
    );
    expect(item?.extractionStatus).toBe('READY');
    expect(item?.wordCount).toBeGreaterThan(60);
  });

  it.each<[string, (url: string) => Promise<SafeFetchResult>]>([
    ['an upstream error', async (url) => response(url, '{}', 500)],
    ['invalid JSON', async (url) => response(url, 'nope')],
    ['a missing post', async (url) => response(url, JSON.stringify({ code: 404, status: null }))],
    ['a network failure', async () => { throw new Error('ECONNRESET'); }],
    ['a timeout', () => new Promise<SafeFetchResult>(() => undefined)],
  ])('uses the generic extractor after %s', async (_name, fx) => {
    const { item, calls, canonicalUrl } = await ingest(
      'https://x.com/adawrites/status/1900000000000000001',
      (url) => (url.startsWith(FXTWITTER_STATUS_ENDPOINT) ? fx(url) : Promise.resolve(xShell(url))),
      20,
    );
    expect(calls).toEqual([`${FXTWITTER_STATUS_ENDPOINT}1900000000000000001`, canonicalUrl]);
    expect(item?.extractionStatus).toBe('FALLBACK');
    expect(item?.extractionReason).toBe('UNREADABLE');
  });

  it('does not call FxTwitter for other X pages', async () => {
    const { calls } = await ingest('https://x.com/adawrites', async (url) => xShell(url));
    expect(calls).toEqual(['https://x.com/adawrites']);
  });
});
