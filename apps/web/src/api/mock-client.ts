import {
  ARTICLE_HTML_CONTENT_TYPE,
  type Collection,
  type ConfirmPdfUploadRequest,
  type ConfirmPdfUploadResponse,
  type CreateUrlItemRequest,
  type CreateUrlItemResponse,
  type GetItemContentUrlResponse,
  type HealthResponse,
  type InitPdfUploadRequest,
  type InitPdfUploadResponse,
  type Item,
  OMNI_LIMITS,
  PDF_CONTENT_TYPE,
  type PutItemContentRequest,
  type PutItemContentResponse,
  type ReextractItemResponse,
  type SyncChangeRecord,
  type SyncMutationResult,
  type SyncMutationsRequest,
  type SyncMutationsResponse,
  type SyncResponse,
  type Tag,
  type UserProfile,
  canonicalizeUrl,
  newId,
  normalizeTagSlug,
  s3ArticleHtmlKey,
  s3OriginalPdfKey,
} from '@omni/shared';
import { deriveTitleFromUrl, extractDomain } from '../lib/format';
import { generateSamplePdfBytes, validatePdfBlob } from '../lib/pdf-utils';
import {
  countWordsFromHtml,
  manualContentToHtml,
} from '../lib/sanitize-preview';
import { ApiRequestError, type OmniApiClient } from './client';

export const DEMO_USER_ID = 'demo-user-omni-0001';
export const DEMO_USER_EMAIL = 'demo@omni.local';

interface SeedArticle {
  item: Item;
  html?: string;
  pdfBlob?: Blob;
}

const ARTICLE_LOCAL_FIRST_HTML = `
<p data-omni-block="0">Reading software has a quiet responsibility: when you open something you saved last week on a subway or a flight, it should already be there. No spinner, no expired session redirect, no broken layout.</p>
<h2 data-omni-block="1">Why Local-First Changes How You Read</h2>
<p data-omni-block="2">Traditional bookmarking apps treat the browser as a thin window onto a remote database. Every click waits on a round-trip, and every dropped packet interrupts flow. By mirroring your library metadata, clean article HTML, and pinned PDFs into IndexedDB, the browser becomes a durable local library.</p>
<blockquote data-omni-block="3"><p>Latency below 16 milliseconds feels instantaneous—like turning a paper page rather than querying a server.</p></blockquote>
<h2 data-omni-block="4">Semantic Block Anchoring Across Devices</h2>
<p data-omni-block="5">Raw pixel scroll offsets break immediately when you switch from a 6-inch phone to a 14-inch laptop display. Paragraphs reflow, margins widen, and font sizes change. Instead of tracking pixels, Omni stamps every top-level semantic element with a stable <code>data-omni-block</code> index.</p>
<p data-omni-block="6">When you close an article halfway through paragraph six on your phone, Omni records both the block index and an estimated completion percentage with an ISO-8601 timestamp. On your laptop, the reader jumps cleanly to block six regardless of viewport width or chosen typography.</p>
<h2 data-omni-block="7">Graceful Fallback for Hostile Web Pages</h2>
<p data-omni-block="8">Not every publisher welcomes automated extractors. Paywalls, aggressive bot interstitials, and JavaScript-only bundles inevitably occur in the wild. A trustworthy library never drops a link just because extraction failed—it preserves the URL, lets you open the original, retry extraction, or paste clean text directly into your private archive.</p>
<pre data-omni-block="9"><code>interface ReadingProgress {
  percent: number;
  anchorIndex?: number;
  page?: number;
  updatedAt: string;
  deviceId: string;
}</code></pre>
<p data-omni-block="10">Combined with DynamoDB conditional Last-Write-Wins updates and a coalescing offline mutation outbox, reading state converges quietly whenever connectivity returns.</p>
`.trim();

const ARTICLE_SERVERLESS_HTML = `
<p data-omni-block="0">Personal tools have a unique economic profile: bursts of intense use followed by long stretches of complete silence. Paying $25 a month for an idle container or database turns a personal utility into a recurring chore.</p>
<h2 data-omni-block="1">Single-Table DynamoDB &amp; Sparse Indexes</h2>
<p data-omni-block="2">With DynamoDB on-demand billing and a single table keyed by <code>USER#&lt;sub&gt;</code>, idle storage costs pennies while every query stays fast and strictly tenant-scoped. Three Global Secondary Indexes cover status feeds, incremental delta sync, and collection membership without joins.</p>
<ul data-omni-block="3">
  <li><strong>GSI1</strong> drives Inbox, Reading, and Archived timelines newest-first.</li>
  <li><strong>GSI2</strong> powers single-call offline delta sync including 90-day soft-delete tombstones.</li>
  <li><strong>GSI3</strong> sparsely indexes items assigned to collections.</li>
</ul>
<h2 data-omni-block="4">Same-Origin CloudFront &amp; Runtime Config</h2>
<p data-omni-block="5">Routing <code>/api/*</code> through CloudFront directly to HTTP API Gateway eliminates production CORS complexity and avoids iOS standalone PWA edge cases. Writing <code>/config.json</code> at CDK deploy time keeps frontend builds environment-agnostic and instantly cacheable for offline boot.</p>
<p data-omni-block="6">The result is a personal reading stack that runs for under a dollar a month at personal scale while remaining ready for multi-user expansion with zero schema migrations.</p>
`.trim();

export class MockDemoApiClient implements OmniApiClient {
  private readonly items = new Map<string, Item>();
  private readonly collections = new Map<string, Collection>();
  private readonly tags = new Map<string, Tag>();
  private readonly articleHtmlByItem = new Map<string, string>();
  private readonly pdfBlobByItem = new Map<string, Blob>();
  private readonly pendingPdfUploads = new Map<string, Blob>();
  private readonly profile: UserProfile;

  constructor() {
    const now = new Date();
    const hoursAgo = (h: number) =>
      new Date(now.getTime() - h * 3600_000).toISOString();

    this.profile = {
      userId: DEMO_USER_ID,
      email: DEMO_USER_EMAIL,
      storageBytesUsed: 184320,
      updatedAt: hoursAgo(24),
    };

    const colSystems: Collection = {
      id: '01JDJ3Q4B2C5D6E7F8G9H0C001',
      userId: DEMO_USER_ID,
      name: 'Systems & Architecture',
      icon: 'layers',
      sortOrder: 0,
      createdAt: hoursAgo(72),
      updatedAt: hoursAgo(72),
    };
    const colEssays: Collection = {
      id: '01JDJ3Q4B2C5D6E7F8G9H0C002',
      userId: DEMO_USER_ID,
      name: 'Essays',
      icon: 'book',
      sortOrder: 1,
      createdAt: hoursAgo(70),
      updatedAt: hoursAgo(70),
    };
    const colPapers: Collection = {
      id: '01JDJ3Q4B2C5D6E7F8G9H0C003',
      userId: DEMO_USER_ID,
      name: 'Papers',
      icon: 'file',
      sortOrder: 2,
      createdAt: hoursAgo(68),
      updatedAt: hoursAgo(68),
    };
    for (const col of [colSystems, colEssays, colPapers]) {
      this.collections.set(col.id, col);
    }

    const seedTags: Tag[] = [
      {
        slug: 'offline-first',
        userId: DEMO_USER_ID,
        label: 'Offline-First',
        color: '#0284c7',
        updatedAt: hoursAgo(60),
      },
      {
        slug: 'aws-serverless',
        userId: DEMO_USER_ID,
        label: 'AWS Serverless',
        color: '#d97706',
        updatedAt: hoursAgo(60),
      },
      {
        slug: 'pdf',
        userId: DEMO_USER_ID,
        label: 'PDF',
        color: '#7c3aed',
        updatedAt: hoursAgo(60),
      },
      {
        slug: 'paywall-demo',
        userId: DEMO_USER_ID,
        label: 'Paywall Demo',
        color: '#dc2626',
        updatedAt: hoursAgo(60),
      },
    ];
    for (const tag of seedTags) {
      this.tags.set(tag.slug, tag);
    }

    const samplePdfBytes = generateSamplePdfBytes();
    const samplePdfBlob = new Blob([samplePdfBytes], {
      type: PDF_CONTENT_TYPE,
    });

    const seeds: SeedArticle[] = [
      {
        item: {
          id: '01JDJ3Q4B2C5D6E7F8G9H0A001',
          userId: DEMO_USER_ID,
          type: 'URL',
          status: 'READING',
          extractionStatus: 'READY',
          title: 'Designing Local-First Reading Tools That Survive Flights',
          sourceUrl: 'https://omni.example.dev/essays/local-first-reading',
          canonicalUrl: 'https://omni.example.dev/essays/local-first-reading',
          author: 'Maya Lin',
          siteName: 'omni.example.dev',
          excerpt:
            'Why IndexedDB mirrors, semantic block anchoring, and coalescing mutation outboxes make personal reading feel instant everywhere.',
          wordCount: countWordsFromHtml(ARTICLE_LOCAL_FIRST_HTML),
          estimatedReadMinutes: 4,
          contentS3Key: s3ArticleHtmlKey(
            DEMO_USER_ID,
            '01JDJ3Q4B2C5D6E7F8G9H0A001',
          ),
          contentHash: 'demo-hash-local-first-v1',
          collectionId: colEssays.id,
          tags: ['offline-first'],
          progress: {
            percent: 28,
            anchorIndex: 3,
            scrollRatio: 0.28,
            updatedAt: hoursAgo(2),
            deviceId: 'demo-phone',
          },
          createdAt: hoursAgo(18),
          updatedAt: hoursAgo(2),
        },
        html: ARTICLE_LOCAL_FIRST_HTML,
      },
      {
        item: {
          id: '01JDJ3Q4B2C5D6E7F8G9H0A002',
          userId: DEMO_USER_ID,
          type: 'URL',
          status: 'INBOX',
          extractionStatus: 'READY',
          title: 'Zero-Idle Serverless Architecture with Single-Table DynamoDB',
          sourceUrl: 'https://omni.example.dev/notes/zero-idle-serverless',
          canonicalUrl: 'https://omni.example.dev/notes/zero-idle-serverless',
          author: 'Samir Patel',
          siteName: 'omni.example.dev',
          excerpt:
            'How three GSIs, CloudFront OAC, and runtime /config.json deliver a sub-$1/month personal web stack ready for multi-user scale.',
          wordCount: countWordsFromHtml(ARTICLE_SERVERLESS_HTML),
          estimatedReadMinutes: 3,
          contentS3Key: s3ArticleHtmlKey(
            DEMO_USER_ID,
            '01JDJ3Q4B2C5D6E7F8G9H0A002',
          ),
          contentHash: 'demo-hash-serverless-v1',
          collectionId: colSystems.id,
          tags: ['aws-serverless', 'offline-first'],
          createdAt: hoursAgo(10),
          updatedAt: hoursAgo(10),
        },
        html: ARTICLE_SERVERLESS_HTML,
      },
      {
        item: {
          id: '01JDJ3Q4B2C5D6E7F8G9H0P003',
          userId: DEMO_USER_ID,
          type: 'PDF',
          status: 'INBOX',
          extractionStatus: 'READY',
          title: 'Omni Offline-First Reading Systems (Sample 3-Page PDF)',
          siteName: 'Local PDF',
          excerpt:
            '3-page generated PDF demonstrating locally bundled PDF.js rendering, zoom, dark invert, Pin Offline, and synced page progress.',
          fileSizeBytes: samplePdfBlob.size,
          pageCount: 3,
          pdfS3Key: s3OriginalPdfKey(
            DEMO_USER_ID,
            '01JDJ3Q4B2C5D6E7F8G9H0P003',
          ),
          contentHash: 'demo-hash-sample-pdf-v1',
          collectionId: colPapers.id,
          tags: ['pdf', 'offline-first'],
          progress: {
            percent: 33,
            page: 1,
            totalPages: 3,
            pageScrollOffset: 0,
            updatedAt: hoursAgo(5),
            deviceId: 'demo-laptop',
          },
          createdAt: hoursAgo(8),
          updatedAt: hoursAgo(5),
        },
        pdfBlob: samplePdfBlob,
      },
      {
        item: {
          id: '01JDJ3Q4B2C5D6E7F8G9H0F004',
          userId: DEMO_USER_ID,
          type: 'URL',
          status: 'INBOX',
          extractionStatus: 'FALLBACK',
          extractionReason: 'PAYWALL_OR_BOT_BLOCK',
          title: 'Subscriber-Only Analysis: The Future of Browser Storage',
          sourceUrl: 'https://paywalled.example.com/browser-storage-2026',
          canonicalUrl: 'https://paywalled.example.com/browser-storage-2026',
          siteName: 'paywalled.example.com',
          excerpt:
            'This sample demonstrates Omni’s graceful fallback flow. Open the original link, retry extraction, or paste text/Markdown below.',
          collectionId: colEssays.id,
          tags: ['paywall-demo'],
          createdAt: hoursAgo(4),
          updatedAt: hoursAgo(4),
        },
      },
    ];

    for (const seed of seeds) {
      this.items.set(seed.item.id, seed.item);
      if (seed.html) {
        this.articleHtmlByItem.set(seed.item.id, seed.html);
      }
      if (seed.pdfBlob) {
        this.pdfBlobByItem.set(seed.item.id, seed.pdfBlob);
      }
    }
  }

  public async getHealth(): Promise<HealthResponse> {
    return {
      ok: true,
      service: 'omni-demo-mock',
      stage: 'demo',
      timestamp: new Date().toISOString(),
    };
  }

  public async sync(params: {
    since?: string;
    cursor?: string;
    limit?: number;
  }): Promise<SyncResponse> {
    const serverTime = new Date().toISOString();
    const since = params.since;
    const changes: SyncChangeRecord[] = [];

    if (!since || this.profile.updatedAt >= since) {
      changes.push({ entityType: 'PROFILE', entity: this.profile });
    }
    for (const col of this.collections.values()) {
      if (!since || col.updatedAt >= since) {
        changes.push({ entityType: 'COLLECTION', entity: col });
      }
    }
    for (const tag of this.tags.values()) {
      if (!since || tag.updatedAt >= since) {
        changes.push({ entityType: 'TAG', entity: tag });
      }
    }
    for (const item of this.items.values()) {
      if (!since || item.updatedAt >= since) {
        changes.push({ entityType: 'ITEM', entity: item });
      }
    }

    return {
      changes,
      nextCursor: null,
      serverTime,
    };
  }

  public async syncMutations(
    request: SyncMutationsRequest,
  ): Promise<SyncMutationsResponse> {
    const serverTime = new Date().toISOString();
    const results: SyncMutationResult[] = [];

    for (const mutation of request.mutations) {
      switch (mutation.type) {
        case 'CREATE_URL': {
          const res = await this.createUrlItem(mutation.payload);
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: res.item.id,
          });
          break;
        }
        case 'UPDATE_ITEM': {
          const existing = this.items.get(mutation.itemId);
          if (!existing) {
            results.push({
              mutationId: mutation.mutationId,
              status: 'SKIPPED',
              entityId: mutation.itemId,
            });
            break;
          }
          const nextTags =
            mutation.payload.tags !== undefined
              ? this.upsertTags(mutation.payload.tags, serverTime)
              : existing.tags;
          const updated: Item = {
            ...existing,
            ...(mutation.payload.title !== undefined
              ? { title: mutation.payload.title }
              : {}),
            ...(mutation.payload.status !== undefined
              ? { status: mutation.payload.status }
              : {}),
            ...(mutation.payload.collectionId !== undefined
              ? { collectionId: mutation.payload.collectionId }
              : {}),
            tags: nextTags,
            updatedAt: serverTime,
          };
          this.items.set(updated.id, updated);
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: updated.id,
          });
          break;
        }
        case 'UPDATE_PROGRESS': {
          const existing = this.items.get(mutation.itemId);
          if (!existing) {
            results.push({
              mutationId: mutation.mutationId,
              status: 'SKIPPED',
              entityId: mutation.itemId,
            });
            break;
          }
          if (
            existing.progress?.updatedAt &&
            existing.progress.updatedAt > mutation.payload.updatedAt
          ) {
            results.push({
              mutationId: mutation.mutationId,
              status: 'CONFLICT',
              entityId: existing.id,
            });
            break;
          }
          const nextStatus =
            existing.status === 'INBOX' &&
            mutation.payload.percent >=
              OMNI_LIMITS.AUTO_PROMOTE_READING_PERCENT
              ? 'READING'
              : existing.status;
          this.items.set(existing.id, {
            ...existing,
            status: nextStatus,
            progress: mutation.payload,
            updatedAt: serverTime,
          });
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: existing.id,
          });
          break;
        }
        case 'DELETE_ITEM': {
          const existing = this.items.get(mutation.itemId);
          if (existing) {
            this.items.set(existing.id, {
              ...existing,
              deletedAt: serverTime,
              updatedAt: serverTime,
            });
          }
          this.articleHtmlByItem.delete(mutation.itemId);
          this.pdfBlobByItem.delete(mutation.itemId);
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: mutation.itemId,
          });
          break;
        }
        case 'CREATE_COLLECTION': {
          const id = mutation.payload.id ?? newId();
          const col: Collection = {
            id,
            userId: DEMO_USER_ID,
            name: mutation.payload.name,
            icon: mutation.payload.icon,
            sortOrder: mutation.payload.sortOrder ?? this.collections.size,
            createdAt: serverTime,
            updatedAt: serverTime,
          };
          this.collections.set(id, col);
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: id,
          });
          break;
        }
        case 'UPDATE_COLLECTION': {
          const existing = this.collections.get(mutation.collectionId);
          if (existing) {
            this.collections.set(existing.id, {
              ...existing,
              ...(mutation.payload.name !== undefined
                ? { name: mutation.payload.name }
                : {}),
              ...(mutation.payload.icon !== undefined
                ? { icon: mutation.payload.icon ?? undefined }
                : {}),
              ...(mutation.payload.sortOrder !== undefined
                ? { sortOrder: mutation.payload.sortOrder }
                : {}),
              updatedAt: serverTime,
            });
          }
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: mutation.collectionId,
          });
          break;
        }
        case 'DELETE_COLLECTION': {
          const existing = this.collections.get(mutation.collectionId);
          if (existing) {
            this.collections.set(existing.id, {
              ...existing,
              deletedAt: serverTime,
              updatedAt: serverTime,
            });
          }
          for (const item of this.items.values()) {
            if (item.collectionId === mutation.collectionId) {
              this.items.set(item.id, {
                ...item,
                collectionId: null,
                updatedAt: serverTime,
              });
            }
          }
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: mutation.collectionId,
          });
          break;
        }
        case 'UPDATE_TAG': {
          const existing = this.tags.get(mutation.slug);
          if (existing) {
            this.tags.set(mutation.slug, {
              ...existing,
              ...(mutation.payload.label !== undefined
                ? { label: mutation.payload.label }
                : {}),
              ...(mutation.payload.color !== undefined
                ? { color: mutation.payload.color ?? undefined }
                : {}),
              updatedAt: serverTime,
            });
          }
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: mutation.slug,
          });
          break;
        }
        case 'DELETE_TAG': {
          const existing = this.tags.get(mutation.slug);
          if (existing) {
            this.tags.set(mutation.slug, {
              ...existing,
              deletedAt: serverTime,
              updatedAt: serverTime,
            });
          }
          for (const item of this.items.values()) {
            if (item.tags.includes(mutation.slug)) {
              this.items.set(item.id, {
                ...item,
                tags: item.tags.filter((t) => t !== mutation.slug),
                updatedAt: serverTime,
              });
            }
          }
          results.push({
            mutationId: mutation.mutationId,
            status: 'APPLIED',
            entityId: mutation.slug,
          });
          break;
        }
      }
    }

    return { results, serverTime };
  }

  public async createUrlItem(
    request: CreateUrlItemRequest,
  ): Promise<CreateUrlItemResponse> {
    const now = new Date().toISOString();
    const canonicalUrl = canonicalizeUrl(request.url);
    for (const existing of this.items.values()) {
      if (!existing.deletedAt && existing.canonicalUrl === canonicalUrl) {
        return { item: existing, deduplicated: true };
      }
    }

    const id = request.itemId ?? newId();
    const tags = this.upsertTags(request.tags ?? [], now);
    const title = request.title?.trim() || deriveTitleFromUrl(canonicalUrl);
    const domain = extractDomain(canonicalUrl) ?? 'web';
    const isPaywallDemo = /paywall|blocked|denied/i.test(canonicalUrl);

    const extractedHtml = `
<p data-omni-block="0">Saved from <strong>${domain}</strong> in Demo Mode. When connected to AWS, Omni’s <code>url-ingest</code> Lambda fetches this page with SSRF protection, runs Readability, sanitizes the DOM, and stores clean reader HTML in S3.</p>
<h2 data-omni-block="1">Article Preview: ${title}</h2>
<p data-omni-block="2">You can test all reading controls right now: adjust serif/sans typography, switch light/sepia/dark themes, scroll through blocks to sync reading progress, assign collections or tags, and read completely offline.</p>
<p data-omni-block="3">Original URL: <a href="${canonicalUrl}" target="_blank" rel="noopener noreferrer">${canonicalUrl}</a></p>
`.trim();

    const item: Item = isPaywallDemo
      ? {
          id,
          userId: DEMO_USER_ID,
          type: 'URL',
          status: 'INBOX',
          extractionStatus: 'FALLBACK',
          extractionReason: 'PAYWALL_OR_BOT_BLOCK',
          title,
          sourceUrl: request.url,
          canonicalUrl,
          siteName: domain,
          excerpt:
            'Simulated paywall/bot block in Demo Mode. Try Paste Text/Markdown or Open Original.',
          collectionId: request.collectionId ?? null,
          tags,
          createdAt: now,
          updatedAt: now,
        }
      : {
          id,
          userId: DEMO_USER_ID,
          type: 'URL',
          status: 'INBOX',
          extractionStatus: 'READY',
          title,
          sourceUrl: request.url,
          canonicalUrl,
          siteName: domain,
          excerpt: `Extracted locally in Demo Mode from ${domain}.`,
          wordCount: countWordsFromHtml(extractedHtml),
          estimatedReadMinutes: 1,
          contentS3Key: s3ArticleHtmlKey(DEMO_USER_ID, id),
          contentHash: `demo-${id}`,
          collectionId: request.collectionId ?? null,
          tags,
          createdAt: now,
          updatedAt: now,
        };

    this.items.set(id, item);
    if (!isPaywallDemo) {
      this.articleHtmlByItem.set(id, extractedHtml);
    }

    return { item, deduplicated: false };
  }

  public async reextractItem(itemId: string): Promise<ReextractItemResponse> {
    const existing = this.items.get(itemId);
    if (!existing) {
      throw new ApiRequestError(404, 'NOT_FOUND', 'Item not found');
    }
    const now = new Date().toISOString();
    const html = `
<p data-omni-block="0">Re-extracted in Demo Mode at ${now}.</p>
<p data-omni-block="1">Clean reader HTML has been refreshed and stored with semantic block anchors for cross-device progress tracking.</p>
`.trim();
    const updated: Item = {
      ...existing,
      extractionStatus: 'READY',
      extractionReason: undefined,
      contentS3Key: s3ArticleHtmlKey(DEMO_USER_ID, itemId),
      contentHash: `reextract-${Date.now()}`,
      wordCount: countWordsFromHtml(html),
      estimatedReadMinutes: 1,
      updatedAt: now,
    };
    this.items.set(itemId, updated);
    this.articleHtmlByItem.set(itemId, html);
    return { item: updated, queued: true };
  }

  public async putItemContent(
    itemId: string,
    request: PutItemContentRequest,
  ): Promise<PutItemContentResponse> {
    const existing = this.items.get(itemId);
    if (!existing) {
      throw new ApiRequestError(404, 'NOT_FOUND', 'Item not found');
    }
    const now = new Date().toISOString();
    const html = manualContentToHtml(request.content, request.format);
    const words = countWordsFromHtml(html);
    const updated: Item = {
      ...existing,
      title: request.title?.trim() || existing.title,
      extractionStatus: 'READY',
      extractionReason: undefined,
      wordCount: words,
      estimatedReadMinutes: Math.max(
        1,
        Math.ceil(words / OMNI_LIMITS.WORDS_PER_MINUTE),
      ),
      contentS3Key: s3ArticleHtmlKey(DEMO_USER_ID, itemId),
      contentHash: `manual-${Date.now()}`,
      updatedAt: now,
    };
    this.items.set(itemId, updated);
    this.articleHtmlByItem.set(itemId, html);
    return { item: updated };
  }

  public async initPdfUpload(
    request: InitPdfUploadRequest,
  ): Promise<InitPdfUploadResponse> {
    if (request.fileSizeBytes > OMNI_LIMITS.MAX_PDF_SIZE_BYTES) {
      throw new ApiRequestError(
        413,
        'PAYLOAD_TOO_LARGE',
        'PDF exceeds 100 MB limit',
      );
    }
    const now = new Date().toISOString();
    const id = request.itemId ?? newId();
    const tags = this.upsertTags(request.tags ?? [], now);
    const title =
      request.title?.trim() ||
      request.fileName.replace(/\.pdf$/i, '').trim() ||
      'Untitled PDF';

    const item: Item = {
      id,
      userId: DEMO_USER_ID,
      type: 'PDF',
      status: 'INBOX',
      extractionStatus: 'UPLOADING',
      title,
      siteName: 'Uploaded PDF',
      fileSizeBytes: request.fileSizeBytes,
      pdfS3Key: s3OriginalPdfKey(DEMO_USER_ID, id),
      collectionId: request.collectionId ?? null,
      tags,
      createdAt: now,
      updatedAt: now,
    };
    this.items.set(id, item);

    return {
      item,
      uploadUrl: `https://demo-upload.omni.local/${id}`,
      expiresAt: new Date(
        Date.now() + OMNI_LIMITS.PRESIGNED_URL_EXPIRY_SECONDS * 1000,
      ).toISOString(),
      requiredHeaders: {
        'Content-Type': PDF_CONTENT_TYPE,
      },
    };
  }

  public async uploadToPresignedUrl(
    uploadUrl: string,
    file: Blob,
    _headers: Record<string, string>,
    onProgress?: (percent: number) => void,
  ): Promise<void> {
    const id = uploadUrl.split('/').at(-1) ?? '';
    onProgress?.(25);
    const validation = await validatePdfBlob(file);
    if (!validation.valid) {
      throw new ApiRequestError(
        422,
        'UNPROCESSABLE_ENTITY',
        validation.error ?? 'Invalid PDF',
      );
    }
    onProgress?.(75);
    this.pendingPdfUploads.set(id, file);
    onProgress?.(100);
  }

  public async confirmPdfUpload(
    itemId: string,
    request?: ConfirmPdfUploadRequest,
  ): Promise<ConfirmPdfUploadResponse> {
    const existing = this.items.get(itemId);
    const uploaded = this.pendingPdfUploads.get(itemId);
    if (!existing || !uploaded) {
      throw new ApiRequestError(404, 'NOT_FOUND', 'Uploaded PDF not found');
    }

    const validation = await validatePdfBlob(uploaded);
    if (!validation.valid) {
      throw new ApiRequestError(
        422,
        'UNPROCESSABLE_ENTITY',
        validation.error ?? 'Invalid PDF magic header',
      );
    }

    const now = new Date().toISOString();
    const updated: Item = {
      ...existing,
      extractionStatus: 'READY',
      fileSizeBytes: uploaded.size,
      pageCount: request?.pageCount ?? existing.pageCount,
      contentHash: `pdf-${uploaded.size}-${Date.now()}`,
      updatedAt: now,
    };
    this.items.set(itemId, updated);
    this.pdfBlobByItem.set(itemId, uploaded);
    this.pendingPdfUploads.delete(itemId);
    return { item: updated };
  }

  public async getItemContentUrl(
    itemId: string,
  ): Promise<GetItemContentUrlResponse> {
    const item = this.items.get(itemId);
    if (!item) {
      throw new ApiRequestError(404, 'NOT_FOUND', 'Item not found');
    }
    const expiresAt = new Date(
      Date.now() + OMNI_LIMITS.PRESIGNED_URL_EXPIRY_SECONDS * 1000,
    ).toISOString();

    if (item.type === 'PDF') {
      return {
        url: `https://demo-content.omni.local/pdf/${itemId}`,
        contentType: PDF_CONTENT_TYPE,
        contentHash: item.contentHash ?? null,
        expiresAt,
      };
    }

    return {
      url: `https://demo-content.omni.local/article/${itemId}`,
      contentType: ARTICLE_HTML_CONTENT_TYPE,
      contentHash: item.contentHash ?? null,
      expiresAt,
    };
  }

  public async fetchArticleHtml(contentUrl: string): Promise<string> {
    const itemId = contentUrl.split('/').at(-1) ?? '';
    const html = this.articleHtmlByItem.get(itemId);
    if (!html) {
      throw new ApiRequestError(404, 'NOT_FOUND', 'Article content missing');
    }
    return html;
  }

  public async fetchPdfBlob(contentUrl: string): Promise<Blob> {
    const itemId = contentUrl.split('/').at(-1) ?? '';
    const blob = this.pdfBlobByItem.get(itemId);
    if (!blob) {
      throw new ApiRequestError(404, 'NOT_FOUND', 'PDF content missing');
    }
    return blob;
  }

  private upsertTags(rawTags: string[], now: string): string[] {
    const slugs: string[] = [];
    for (const raw of rawTags) {
      let slug: string;
      try {
        slug = normalizeTagSlug(raw);
      } catch {
        continue;
      }
      if (!slugs.includes(slug)) {
        slugs.push(slug);
      }
      const existing = this.tags.get(slug);
      if (!existing || existing.deletedAt) {
        this.tags.set(slug, {
          slug,
          userId: DEMO_USER_ID,
          label: raw.trim(),
          updatedAt: now,
        });
      }
    }
    return slugs;
  }
}
