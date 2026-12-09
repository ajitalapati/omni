import { s3ArticleHtmlKey, s3OriginalPdfKey } from '@omni/shared';
import { describe, expect, it } from 'vitest';
import { SsrfBlockedError } from '../src/extract/ssrf.js';
import { createUrlIngestHandler } from '../src/handlers/url-ingest.js';
import { createTestDeps, makeSqsEvent } from './helpers/fakes.js';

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
