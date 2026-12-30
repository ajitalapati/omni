import { describe, expect, it } from 'vitest';
import {
  OMNI_LIMITS,
  canonicalizeUrl,
  cleanPdfTitleLabel,
  hostnameWithoutWww,
  mergeReaderPrefs,
  parseXStatusUrl,
  readerPrefsSchema,
  collectionKey,
  computeSoftDeleteTtl,
  createUrlItemRequestSchema,
  decodeIdTime,
  gsi1HighlightKey,
  gsi1ItemStatusKey,
  gsi2SyncKey,
  gsi2SyncSinceLowerBound,
  gsi3CollectionKey,
  hashCanonicalUrl,
  highlightKey,
  initPdfUploadRequestSchema,
  isValidUlid,
  itemKey,
  newId,
  newMonotonicId,
  normalizeTagSlug,
  profileKey,
  runtimeConfigSchema,
  s3ArticleHtmlKey,
  s3ArticleTextKey,
  s3ItemPrefix,
  s3OriginalPdfKey,
  s3UserPrefix,
  syncMutationsRequestSchema,
  tagCatalogKey,
  tagItemLinkKey,
  updateProgressRequestSchema,
  urlDedupKey,
  urlIngestMessageSchema,
} from '../src/index.js';

describe('ULID helpers', () => {
  it('generates valid ULIDs and decodes timestamps', () => {
    const ts = Date.parse('2026-11-29T16:00:00.000Z');
    const id = newId(ts);
    expect(isValidUlid(id)).toBe(true);
    expect(decodeIdTime(id)).toBe(ts);
    expect(isValidUlid('not-a-ulid')).toBe(false);
  });

  it('generates monotonically increasing ULIDs at the same timestamp', () => {
    const ts = Date.parse('2026-11-29T16:00:00.000Z');
    const a = newMonotonicId(ts);
    const b = newMonotonicId(ts);
    expect(a < b).toBe(true);
  });
});

describe('URL canonicalization and hashing', () => {
  it('strips tracking params, fragments, default ports, and trailing slashes while sorting params', () => {
    const canonical = canonicalizeUrl(
      'HTTPS://Example.COM:443/articles/post/?utm_source=hn&b=2&fbclid=xyz&a=1#section-2',
    );
    expect(canonical).toBe('https://example.com/articles/post?a=1&b=2');
  });

  it('normalizes X status URLs and drops share parameters', async () => {
    const expected = 'https://x.com/eladgil/status/2133665154470683001';
    for (const url of [
      'https://x.com/eladgil/status/2133665154470683001?Ow=VCil9m7hJQjrUGFrJNY&s=46',
      'https://twitter.com/EladGil/status/2133665154470683001?t=abc#top',
      'http://mobile.twitter.com/eladgil/status/2133665154470683001/',
      'https://www.x.com/eladgil/status/2133665154470683001/photo/1',
    ]) {
      expect(canonicalizeUrl(url)).toBe(expected);
    }
    expect(parseXStatusUrl(expected)?.id).toBe('2133665154470683001');
    expect(canonicalizeUrl('https://x.com/i/web/status/123456')).toBe(
      'https://x.com/i/status/123456',
    );
    const a = await hashCanonicalUrl(`${expected}?s=20&t=one`);
    const b = await hashCanonicalUrl(`${expected}?t=two`);
    expect(a.urlHash).toBe(b.urlHash);
  });

  it('leaves non-status and lookalike URLs alone', () => {
    for (const url of [
      'https://x.com/eladgil',
      'https://x.com/i/article/2133660391771426816',
      'https://x.com/eladgil/status/abc',
      'https://x.com.evil.test/eladgil/status/123456',
      'https://x.com:8443/eladgil/status/123456',
    ]) {
      expect(parseXStatusUrl(url)).toBeUndefined();
    }
    expect(canonicalizeUrl('https://x.com/search?q=ai')).toBe('https://x.com/search?q=ai');
  });

  it('rejects non-http(s) URLs', () => {
    expect(() => canonicalizeUrl('javascript:alert(1)')).toThrow();
    expect(() => canonicalizeUrl('file:///etc/passwd')).toThrow();
  });

  it('strips www from hostnames and returns null for invalid URLs', () => {
    expect(hostnameWithoutWww('https://www.example.com/path')).toBe(
      'example.com',
    );
    expect(hostnameWithoutWww('not a url')).toBeNull();
  });

  it('cleans PDF file labels without applying title length limits', () => {
    expect(cleanPdfTitleLabel('My_Paper-v2.PDF')).toBe('My Paper v2');
    expect(cleanPdfTitleLabel('.pdf')).toBe('');
  });

  it('produces stable sha256 hashes for equivalent URLs', async () => {
    const first = await hashCanonicalUrl(
      'https://example.com/read?utm_medium=email&id=42',
    );
    const second = await hashCanonicalUrl('https://EXAMPLE.com/read/?id=42#top');
    expect(first.canonicalUrl).toBe(second.canonicalUrl);
    expect(first.urlHash).toBe(second.urlHash);
    expect(first.urlHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('Reader prefs merge', () => {
  it('fills schema defaults and lets a patch override stored values', () => {
    expect(mergeReaderPrefs(undefined, {})).toEqual(readerPrefsSchema.parse({}));
    const merged = mergeReaderPrefs(readerPrefsSchema.parse({ theme: 'sepia' }), {
      theme: 'dark',
      fontSizePx: 20,
    });
    expect(merged.theme).toBe('dark');
    expect(merged.fontSizePx).toBe(20);
    expect(merged.fontFamily).toBe('serif');
  });
});

describe('Tag slug helpers', () => {
  it('normalizes tag labels into clean slugs', () => {
    expect(normalizeTagSlug('  Distributed Systems! ')).toBe(
      'distributed-systems',
    );
    expect(normalizeTagSlug('AI / ML')).toBe('ai-ml');
  });

  it('rejects empty or punctuation-only tag labels', () => {
    expect(() => normalizeTagSlug('   ---   ')).toThrow();
  });
});

describe('DynamoDB key and GSI builders', () => {
  const uid = 'sub-123';
  const itemId = '01JDJ3Q4B2C5D6E7F8G9H0JKLM';
  const colId = '01JDJ3Q4B2C5D6E7F8G9H0JKLP';
  const hlId = '01JDJ3Q4B2C5D6E7F8G9H0JKLQ';
  const ts = '2026-11-29T16:00:00.000Z';

  it('builds tenant-scoped base table keys matching architecture plan', () => {
    expect(profileKey(uid)).toEqual({ PK: 'USER#sub-123', SK: 'PROFILE' });
    expect(itemKey(uid, itemId)).toEqual({
      PK: 'USER#sub-123',
      SK: `ITEM#${itemId}`,
    });
    expect(urlDedupKey(uid, 'abc123')).toEqual({
      PK: 'USER#sub-123',
      SK: 'URL#abc123',
    });
    expect(collectionKey(uid, colId)).toEqual({
      PK: 'USER#sub-123',
      SK: `COL#${colId}`,
    });
    expect(tagCatalogKey(uid, 'systems')).toEqual({
      PK: 'USER#sub-123',
      SK: 'TAG#systems',
    });
    expect(tagItemLinkKey(uid, 'systems', ts, itemId)).toEqual({
      PK: 'USER#sub-123#TAG#systems',
      SK: `${ts}#ITEM#${itemId}`,
    });
    expect(highlightKey(uid, itemId, hlId)).toEqual({
      PK: `USER#sub-123#ITEM#${itemId}`,
      SK: `HL#${hlId}`,
    });
  });

  it('builds GSI1, GSI2, and GSI3 keys', () => {
    expect(gsi1ItemStatusKey(uid, 'INBOX', ts, itemId)).toEqual({
      GSI1PK: 'USER#sub-123#STATUS#INBOX',
      GSI1SK: `${ts}#${itemId}`,
    });
    expect(gsi1HighlightKey(uid, ts, hlId)).toEqual({
      GSI1PK: 'USER#sub-123#HIGHLIGHTS',
      GSI1SK: `${ts}#${hlId}`,
    });
    expect(gsi2SyncKey(uid, ts, 'ITEM', itemId)).toEqual({
      GSI2PK: 'USER#sub-123#SYNC',
      GSI2SK: `${ts}#ITEM#${itemId}`,
    });
    expect(gsi2SyncSinceLowerBound(ts)).toBe(ts);
    expect(gsi3CollectionKey(uid, colId, ts, itemId)).toEqual({
      GSI3PK: `USER#sub-123#COL#${colId}`,
      GSI3SK: `${ts}#${itemId}`,
    });
  });

  it('computes 90-day soft-delete TTL in Unix epoch seconds', () => {
    const ttl = computeSoftDeleteTtl('2026-11-29T16:00:00.000Z');
    const expected =
      Math.floor(Date.parse('2026-11-29T16:00:00.000Z') / 1000) +
      OMNI_LIMITS.SOFT_DELETE_TTL_DAYS * 86400;
    expect(ttl).toBe(expected);
  });
});

describe('S3 key builders', () => {
  it('builds tenant-scoped S3 object keys', () => {
    const uid = 'user-abc';
    const itemId = '01JDJ3Q4B2C5D6E7F8G9H0JKLM';
    expect(s3UserPrefix(uid)).toBe('users/user-abc/');
    expect(s3ItemPrefix(uid, itemId)).toBe(`users/user-abc/items/${itemId}/`);
    expect(s3ArticleHtmlKey(uid, itemId)).toBe(
      `users/user-abc/items/${itemId}/article.html`,
    );
    expect(s3ArticleTextKey(uid, itemId)).toBe(
      `users/user-abc/items/${itemId}/article.txt`,
    );
    expect(s3OriginalPdfKey(uid, itemId)).toBe(
      `users/user-abc/items/${itemId}/original.pdf`,
    );
  });

  it('rejects path traversal segments', () => {
    expect(() => s3UserPrefix('../other')).toThrow();
    expect(() => s3OriginalPdfKey('u1', 'a/b')).toThrow();
  });
});

describe('API and domain Zod schemas', () => {
  it('validates URL save and PDF upload init limits', () => {
    expect(
      createUrlItemRequestSchema.safeParse({
        url: 'https://arxiv.org/abs/2401.00001',
        tags: ['papers'],
      }).success,
    ).toBe(true);

    expect(
      createUrlItemRequestSchema.safeParse({
        url: 'ftp://example.com/file',
      }).success,
    ).toBe(false);

    expect(
      initPdfUploadRequestSchema.safeParse({
        fileName: 'paper.pdf',
        fileSizeBytes: OMNI_LIMITS.MAX_PDF_SIZE_BYTES + 1,
        contentType: 'application/pdf',
      }).success,
    ).toBe(false);
  });

  it('validates reading progress, runtime config, ingest messages, and offline mutations', () => {
    const itemId = newId();
    const mutationId = newId();
    const now = '2026-11-29T16:00:00.000Z';

    expect(
      updateProgressRequestSchema.safeParse({
        percent: 42.5,
        anchorIndex: 14,
        scrollRatio: 0.42,
        updatedAt: now,
        deviceId: 'iphone-16-pro',
      }).success,
    ).toBe(true);

    expect(
      runtimeConfigSchema.safeParse({
        region: 'us-east-1',
        userPoolId: 'us-east-1_abc123',
        userPoolClientId: 'client123',
        apiBaseUrl: '/api/v1',
      }).success,
    ).toBe(true);

    expect(
      urlIngestMessageSchema.safeParse({
        userId: 'sub-1',
        itemId,
        url: 'https://example.com/article',
        requestedAt: now,
      }).success,
    ).toBe(true);

    expect(
      syncMutationsRequestSchema.safeParse({
        mutations: [
          {
            mutationId,
            createdAt: now,
            type: 'UPDATE_PROGRESS',
            itemId,
            payload: {
              percent: 12,
              page: 3,
              totalPages: 25,
              pageScrollOffset: 0.5,
              updatedAt: now,
              deviceId: 'macbook-pro',
            },
          },
        ],
      }).success,
    ).toBe(true);
  });
});
