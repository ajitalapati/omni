import {
  type Collection,
  type Item,
  type ItemStatus,
  OMNI_LIMITS,
  PDF_CONTENT_TYPE,
  type ReaderPrefs,
  type ReadingProgress,
  type SyncChangeRecord,
  type Tag,
  type UrlIngestMessage,
  type UserProfile,
  computeSoftDeleteTtl,
  newId,
  normalizeTagSlug,
  s3ItemPrefix,
} from '@omni/shared';
import type { APIGatewayProxyEventV2, SQSEvent } from 'aws-lambda';
import type { ApiDependencies } from '../../src/lib/clients.js';
import { HttpError } from '../../src/lib/http.js';
import type { IngestQueue } from '../../src/lib/queue.js';
import type {
  ContentStore,
  ObjectHead,
  PresignedGetResult,
  PresignedUploadResult,
} from '../../src/lib/s3-storage.js';
import type {
  CreatePdfItemParams,
  CreateUrlItemParams,
  ListItemsParams,
  OmniRepo,
  UpdateItemExtractionParams,
  UpdateItemParams,
} from '../../src/repo/omni-repo.js';

interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
  eTag: string;
}

export class FakeContentStore implements ContentStore {
  readonly objects = new Map<string, StoredObject>();

  async putObject(
    key: string,
    body: string | Uint8Array,
    contentType: string,
  ): Promise<void> {
    const bytes =
      typeof body === 'string' ? new TextEncoder().encode(body) : body;
    this.objects.set(key, {
      bytes: new Uint8Array(bytes),
      contentType,
      eTag: `"etag-${key}-${bytes.byteLength}"`,
    });
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    return {
      contentLength: found.bytes.byteLength,
      contentType: found.contentType,
      eTag: found.eTag,
    };
  }

  async getObjectRange(
    key: string,
    startByte: number,
    endByte: number,
  ): Promise<Uint8Array | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    return found.bytes.slice(startByte, endByte + 1);
  }

  async getObjectText(key: string): Promise<string | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    return new TextDecoder('utf-8').decode(found.bytes);
  }

  async deleteItemObjects(userId: string, itemId: string): Promise<number> {
    const prefix = s3ItemPrefix(userId, itemId);
    let deleted = 0;
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) {
        this.objects.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  async createPdfUploadUrl(
    key: string,
    fileSizeBytes: number,
  ): Promise<PresignedUploadResult> {
    return {
      uploadUrl: `https://s3.example.test/upload/${encodeURIComponent(key)}?size=${fileSizeBytes}`,
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
      requiredHeaders: {
        'content-type': PDF_CONTENT_TYPE,
        'content-length': String(fileSizeBytes),
      },
    };
  }

  async createGetUrl(key: string): Promise<PresignedGetResult> {
    return {
      url: `https://s3.example.test/download/${encodeURIComponent(key)}`,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    };
  }
}

export class FakeIngestQueue implements IngestQueue {
  readonly messages: UrlIngestMessage[] = [];

  async enqueueUrlIngest(message: UrlIngestMessage): Promise<void> {
    this.messages.push(message);
  }
}

export class InMemoryOmniRepo implements OmniRepo {
  private readonly profiles = new Map<string, UserProfile>();
  private readonly items = new Map<string, Item>();
  private readonly urlIndex = new Map<string, string>();
  private readonly collections = new Map<string, Collection>();
  private readonly tags = new Map<string, Tag>();
  private readonly mutations = new Set<string>();
  private readonly syncLog: Array<{
    userId: string;
    updatedAt: string;
    record: SyncChangeRecord;
  }> = [];

  private itemKey(userId: string, itemId: string): string {
    return `${userId}::${itemId}`;
  }

  private urlKey(userId: string, urlHash: string): string {
    return `${userId}::${urlHash}`;
  }

  private colKey(userId: string, collectionId: string): string {
    return `${userId}::${collectionId}`;
  }

  private tagKey(userId: string, slug: string): string {
    return `${userId}::${slug}`;
  }

  private recordSync(
    userId: string,
    updatedAt: string,
    record: SyncChangeRecord,
  ): void {
    this.syncLog.push({ userId, updatedAt, record });
  }

  private ensureTags(
    userId: string,
    rawTags: string[] | undefined,
    now: string,
  ): string[] {
    const slugs: string[] = [];
    for (const raw of rawTags ?? []) {
      const slug = normalizeTagSlug(raw);
      if (!slugs.includes(slug)) {
        slugs.push(slug);
      }
      const key = this.tagKey(userId, slug);
      const existing = this.tags.get(key);
      if (!existing || existing.deletedAt) {
        const tag: Tag = {
          slug,
          userId,
          label: raw.trim(),
          updatedAt: now,
        };
        this.tags.set(key, tag);
        this.recordSync(userId, now, { entityType: 'TAG', entity: tag });
      }
    }
    return slugs;
  }

  async getProfile(userId: string): Promise<UserProfile | null> {
    return this.profiles.get(userId) ?? null;
  }

  async upsertProfile(
    userId: string,
    email: string,
    readerPrefsPatch: Partial<ReaderPrefs>,
    now: string = new Date().toISOString(),
  ): Promise<UserProfile> {
    const existing = this.profiles.get(userId);
    const profile: UserProfile = {
      userId,
      email: existing?.email ?? email,
      readerPrefs: {
        fontFamily:
          readerPrefsPatch.fontFamily ??
          existing?.readerPrefs.fontFamily ??
          'serif',
        fontSizePx:
          readerPrefsPatch.fontSizePx ?? existing?.readerPrefs.fontSizePx ?? 18,
        lineHeight:
          readerPrefsPatch.lineHeight ??
          existing?.readerPrefs.lineHeight ??
          1.65,
        contentWidth:
          readerPrefsPatch.contentWidth ??
          existing?.readerPrefs.contentWidth ??
          'medium',
        theme: readerPrefsPatch.theme ?? existing?.readerPrefs.theme ?? 'system',
        pdfInvertDarkMode:
          readerPrefsPatch.pdfInvertDarkMode ??
          existing?.readerPrefs.pdfInvertDarkMode ??
          false,
        bionicReading:
          readerPrefsPatch.bionicReading ??
          existing?.readerPrefs.bionicReading ??
          false,
      },
      storageBytesUsed: existing?.storageBytesUsed ?? 0,
      updatedAt: now,
    };
    this.profiles.set(userId, profile);
    this.recordSync(userId, now, { entityType: 'PROFILE', entity: profile });
    return profile;
  }

  async getItem(userId: string, itemId: string): Promise<Item | null> {
    return this.items.get(this.itemKey(userId, itemId)) ?? null;
  }

  async findActiveItemByUrlHash(
    userId: string,
    urlHash: string,
  ): Promise<Item | null> {
    const itemId = this.urlIndex.get(this.urlKey(userId, urlHash));
    if (!itemId) return null;
    const item = await this.getItem(userId, itemId);
    return item && !item.deletedAt ? item : null;
  }

  async createUrlItem(
    userId: string,
    params: CreateUrlItemParams,
  ): Promise<{ item: Item; deduplicated: boolean }> {
    const existing = await this.findActiveItemByUrlHash(userId, params.urlHash);
    if (existing) {
      return { item: existing, deduplicated: true };
    }

    const now = params.now ?? new Date().toISOString();
    const id = params.itemId ?? newId();
    const tags = this.ensureTags(userId, params.tags, now);
    const item: Item = {
      id,
      userId,
      type: 'URL',
      status: 'INBOX',
      extractionStatus: 'PENDING',
      title: params.title,
      sourceUrl: params.sourceUrl,
      canonicalUrl: params.canonicalUrl,
      ...(params.siteName ? { siteName: params.siteName } : {}),
      ...(params.collectionId ? { collectionId: params.collectionId } : {}),
      tags,
      createdAt: now,
      updatedAt: now,
    };
    this.items.set(this.itemKey(userId, id), item);
    this.urlIndex.set(this.urlKey(userId, params.urlHash), id);
    this.recordSync(userId, now, { entityType: 'ITEM', entity: item });
    return { item, deduplicated: false };
  }

  async createPdfItem(
    userId: string,
    params: CreatePdfItemParams,
  ): Promise<Item> {
    const now = params.now ?? new Date().toISOString();
    const id = params.itemId ?? newId();
    const tags = this.ensureTags(userId, params.tags, now);
    const item: Item = {
      id,
      userId,
      type: 'PDF',
      status: 'INBOX',
      extractionStatus: 'UPLOADING',
      title: params.title,
      fileSizeBytes: params.fileSizeBytes,
      pdfS3Key: params.pdfS3Key,
      ...(params.collectionId ? { collectionId: params.collectionId } : {}),
      tags,
      createdAt: now,
      updatedAt: now,
    };
    this.items.set(this.itemKey(userId, id), item);
    this.recordSync(userId, now, { entityType: 'ITEM', entity: item });
    return item;
  }

  async listItems(
    userId: string,
    params: ListItemsParams,
  ): Promise<{ items: Item[]; nextCursor: string | null }> {
    const normalizedTag = params.tag ? normalizeTagSlug(params.tag) : undefined;
    const all = [...this.items.values()]
      .filter((item) => item.userId === userId && !item.deletedAt)
      .filter((item) => !params.status || item.status === params.status)
      .filter(
        (item) =>
          !params.collectionId || item.collectionId === params.collectionId,
      )
      .filter((item) => !normalizedTag || item.tags.includes(normalizedTag))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const offset = params.cursor ? Number.parseInt(params.cursor, 10) || 0 : 0;
    const slice = all.slice(offset, offset + params.limit);
    const nextCursor =
      offset + params.limit < all.length ? String(offset + params.limit) : null;
    return { items: slice, nextCursor };
  }

  async updateItem(
    userId: string,
    itemId: string,
    params: UpdateItemParams,
  ): Promise<Item> {
    const existing = await this.getItem(userId, itemId);
    if (!existing || existing.deletedAt) {
      throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
    }
    const now = params.now ?? new Date().toISOString();
    const nextTags =
      params.tags !== undefined
        ? this.ensureTags(userId, params.tags, now)
        : existing.tags;

    const updated: Item = {
      ...existing,
      title: params.title ?? existing.title,
      status: params.status ?? existing.status,
      tags: nextTags,
      updatedAt: now,
    };
    if (params.collectionId === null) {
      delete updated.collectionId;
    } else if (params.collectionId !== undefined) {
      updated.collectionId = params.collectionId;
    }

    this.items.set(this.itemKey(userId, itemId), updated);
    this.recordSync(userId, now, { entityType: 'ITEM', entity: updated });
    return updated;
  }

  async updateItemExtraction(
    userId: string,
    itemId: string,
    params: UpdateItemExtractionParams,
  ): Promise<Item> {
    const existing = await this.getItem(userId, itemId);
    if (!existing || existing.deletedAt) {
      throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
    }
    const now = params.now ?? new Date().toISOString();
    const updated: Item = {
      ...existing,
      type: params.type ?? existing.type,
      extractionStatus: params.extractionStatus,
      title: params.title ?? existing.title,
      canonicalUrl: params.canonicalUrl ?? existing.canonicalUrl,
      author: params.author ?? existing.author,
      siteName: params.siteName ?? existing.siteName,
      excerpt: params.excerpt ?? existing.excerpt,
      wordCount: params.wordCount ?? existing.wordCount,
      estimatedReadMinutes:
        params.estimatedReadMinutes ?? existing.estimatedReadMinutes,
      fileSizeBytes: params.fileSizeBytes ?? existing.fileSizeBytes,
      pageCount: params.pageCount ?? existing.pageCount,
      contentS3Key: params.contentS3Key ?? existing.contentS3Key,
      textS3Key: params.textS3Key ?? existing.textS3Key,
      pdfS3Key: params.pdfS3Key ?? existing.pdfS3Key,
      contentHash: params.contentHash ?? existing.contentHash,
      updatedAt: now,
    };
    if (params.extractionReason === null) {
      delete updated.extractionReason;
    } else if (params.extractionReason !== undefined) {
      updated.extractionReason = params.extractionReason;
    }
    this.items.set(this.itemKey(userId, itemId), updated);
    this.recordSync(userId, now, { entityType: 'ITEM', entity: updated });
    return updated;
  }

  async updateProgress(
    userId: string,
    itemId: string,
    progress: ReadingProgress,
    now: string = new Date().toISOString(),
  ): Promise<{ item: Item; applied: boolean }> {
    const existing = await this.getItem(userId, itemId);
    if (!existing || existing.deletedAt) {
      throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
    }
    if (
      existing.progress?.updatedAt &&
      existing.progress.updatedAt > progress.updatedAt
    ) {
      return { item: existing, applied: false };
    }
    const nextStatus: ItemStatus =
      existing.status === 'INBOX' &&
      progress.percent >= OMNI_LIMITS.AUTO_PROMOTE_READING_PERCENT
        ? 'READING'
        : existing.status;

    const updated: Item = {
      ...existing,
      status: nextStatus,
      progress,
      updatedAt: now,
    };
    this.items.set(this.itemKey(userId, itemId), updated);
    this.recordSync(userId, now, { entityType: 'ITEM', entity: updated });
    return { item: updated, applied: true };
  }

  async softDeleteItem(
    userId: string,
    itemId: string,
    now: string = new Date().toISOString(),
  ): Promise<{ item: Item; deletedAt: string }> {
    const existing = await this.getItem(userId, itemId);
    if (!existing) {
      throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
    }
    if (existing.deletedAt) {
      return { item: existing, deletedAt: existing.deletedAt };
    }
    const updated: Item = {
      ...existing,
      deletedAt: now,
      updatedAt: now,
      ttl: computeSoftDeleteTtl(now),
    };
    this.items.set(this.itemKey(userId, itemId), updated);
    for (const [k, v] of [...this.urlIndex.entries()]) {
      if (k.startsWith(`${userId}::`) && v === itemId) {
        this.urlIndex.delete(k);
      }
    }
    this.recordSync(userId, now, { entityType: 'ITEM', entity: updated });
    return { item: updated, deletedAt: now };
  }

  async listCollections(userId: string): Promise<Collection[]> {
    return [...this.collections.values()]
      .filter((col) => col.userId === userId && !col.deletedAt)
      .sort(
        (a, b) =>
          a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
      );
  }

  async createCollection(
    userId: string,
    input: { id?: string; name: string; icon?: string; sortOrder?: number },
    now: string = new Date().toISOString(),
  ): Promise<Collection> {
    const id = input.id ?? newId();
    const col: Collection = {
      id,
      userId,
      name: input.name,
      ...(input.icon ? { icon: input.icon } : {}),
      sortOrder: input.sortOrder ?? 0,
      createdAt: now,
      updatedAt: now,
    };
    this.collections.set(this.colKey(userId, id), col);
    this.recordSync(userId, now, { entityType: 'COLLECTION', entity: col });
    return col;
  }

  async updateCollection(
    userId: string,
    collectionId: string,
    patch: { name?: string; icon?: string | null; sortOrder?: number },
    now: string = new Date().toISOString(),
  ): Promise<Collection> {
    const existing = this.collections.get(this.colKey(userId, collectionId));
    if (!existing || existing.deletedAt) {
      throw new HttpError(
        404,
        'NOT_FOUND',
        `Collection ${collectionId} not found`,
      );
    }
    const updated: Collection = {
      ...existing,
      name: patch.name ?? existing.name,
      sortOrder: patch.sortOrder ?? existing.sortOrder,
      updatedAt: now,
    };
    if (patch.icon === null) {
      delete updated.icon;
    } else if (patch.icon !== undefined) {
      updated.icon = patch.icon;
    }
    this.collections.set(this.colKey(userId, collectionId), updated);
    this.recordSync(userId, now, { entityType: 'COLLECTION', entity: updated });
    return updated;
  }

  async softDeleteCollection(
    userId: string,
    collectionId: string,
    now: string = new Date().toISOString(),
  ): Promise<{ collectionId: string; deletedAt: string }> {
    const existing = this.collections.get(this.colKey(userId, collectionId));
    if (!existing) {
      throw new HttpError(
        404,
        'NOT_FOUND',
        `Collection ${collectionId} not found`,
      );
    }
    const updated: Collection = {
      ...existing,
      deletedAt: now,
      updatedAt: now,
      ttl: computeSoftDeleteTtl(now),
    };
    this.collections.set(this.colKey(userId, collectionId), updated);
    this.recordSync(userId, now, { entityType: 'COLLECTION', entity: updated });
    return { collectionId, deletedAt: now };
  }

  async listTags(userId: string): Promise<Tag[]> {
    return [...this.tags.values()]
      .filter((tag) => tag.userId === userId && !tag.deletedAt)
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  async upsertTag(
    userId: string,
    input: { label: string; slug?: string; color?: string },
    now: string = new Date().toISOString(),
  ): Promise<Tag> {
    const slug = normalizeTagSlug(input.slug ?? input.label);
    const tag: Tag = {
      slug,
      userId,
      label: input.label.trim(),
      ...(input.color ? { color: input.color } : {}),
      updatedAt: now,
    };
    this.tags.set(this.tagKey(userId, slug), tag);
    this.recordSync(userId, now, { entityType: 'TAG', entity: tag });
    return tag;
  }

  async updateTag(
    userId: string,
    rawSlug: string,
    patch: { label?: string; color?: string | null },
    now: string = new Date().toISOString(),
  ): Promise<Tag> {
    const slug = normalizeTagSlug(rawSlug);
    const existing = this.tags.get(this.tagKey(userId, slug));
    if (!existing || existing.deletedAt) {
      throw new HttpError(404, 'NOT_FOUND', `Tag ${slug} not found`);
    }
    const updated: Tag = {
      ...existing,
      label: patch.label ?? existing.label,
      updatedAt: now,
    };
    if (patch.color === null) {
      delete updated.color;
    } else if (patch.color !== undefined) {
      updated.color = patch.color;
    }
    this.tags.set(this.tagKey(userId, slug), updated);
    this.recordSync(userId, now, { entityType: 'TAG', entity: updated });
    return updated;
  }

  async softDeleteTag(
    userId: string,
    rawSlug: string,
    now: string = new Date().toISOString(),
  ): Promise<{ slug: string; deletedAt: string }> {
    const slug = normalizeTagSlug(rawSlug);
    const existing = this.tags.get(this.tagKey(userId, slug));
    if (!existing) {
      throw new HttpError(404, 'NOT_FOUND', `Tag ${slug} not found`);
    }
    const updated: Tag = {
      ...existing,
      deletedAt: now,
      updatedAt: now,
      ttl: computeSoftDeleteTtl(now),
    };
    this.tags.set(this.tagKey(userId, slug), updated);
    this.recordSync(userId, now, { entityType: 'TAG', entity: updated });
    return { slug, deletedAt: now };
  }

  async querySyncChanges(
    userId: string,
    params: { since?: string; cursor?: string; limit: number },
  ): Promise<{ changes: SyncChangeRecord[]; nextCursor: string | null }> {
    const latestByKey = new Map<
      string,
      { updatedAt: string; record: SyncChangeRecord }
    >();
    for (const entry of this.syncLog) {
      if (entry.userId !== userId) continue;
      if (params.since && entry.updatedAt <= params.since) continue;
      const entityId =
        entry.record.entityType === 'TAG'
          ? entry.record.entity.slug
          : entry.record.entityType === 'PROFILE'
            ? entry.record.entity.userId
            : entry.record.entity.id;
      const key = `${entry.record.entityType}#${entityId}`;
      latestByKey.set(key, {
        updatedAt: entry.updatedAt,
        record: entry.record,
      });
    }

    const sorted = [...latestByKey.values()].sort((a, b) =>
      a.updatedAt.localeCompare(b.updatedAt),
    );
    const offset = params.cursor ? Number.parseInt(params.cursor, 10) || 0 : 0;
    const page = sorted.slice(offset, offset + params.limit);
    const nextCursor =
      offset + params.limit < sorted.length
        ? String(offset + params.limit)
        : null;
    return {
      changes: page.map((p) => p.record),
      nextCursor,
    };
  }

  async claimMutationReceipt(
    userId: string,
    mutationId: string,
  ): Promise<boolean> {
    const key = `${userId}::${mutationId}`;
    if (this.mutations.has(key)) return false;
    this.mutations.add(key);
    return true;
  }
}

export function createTestDeps(fixedNow?: () => string): {
  repo: InMemoryOmniRepo;
  contentStore: FakeContentStore;
  queue: FakeIngestQueue;
  deps: ApiDependencies;
} {
  const repo = new InMemoryOmniRepo();
  const contentStore = new FakeContentStore();
  const queue = new FakeIngestQueue();
  const deps: ApiDependencies = {
    repo,
    contentStore,
    queue,
    now: fixedNow ?? (() => new Date().toISOString()),
  };
  return { repo, contentStore, queue, deps };
}

export function makeApiEvent(options: {
  method: string;
  path: string;
  userId?: string | null;
  email?: string;
  body?: unknown;
  query?: Record<string, string>;
}): APIGatewayProxyEventV2 {
  const userId = options.userId === undefined ? 'user-sub-123' : options.userId;
  return {
    version: '2.0',
    routeKey: `${options.method} ${options.path}`,
    rawPath: options.path,
    rawQueryString: options.query
      ? new URLSearchParams(options.query).toString()
      : '',
    headers: {
      'content-type': 'application/json',
    },
    queryStringParameters: options.query,
    body:
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body),
    isBase64Encoded: false,
    requestContext: {
      accountId: '123456789012',
      apiId: 'test-api',
      domainName: 'api.example.test',
      domainPrefix: 'api',
      http: {
        method: options.method,
        path: options.path,
        protocol: 'HTTP/1.1',
        sourceIp: '203.0.113.10',
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: `${options.method} ${options.path}`,
      stage: '$default',
      time: '01/Jan/2026:00:00:00 +0000',
      timeEpoch: 1767225600000,
      ...(userId
        ? {
            authorizer: {
              jwt: {
                claims: {
                  sub: userId,
                  email: options.email ?? 'owner@omni.test',
                },
                scopes: [],
              },
            },
          }
        : {}),
    },
  } as unknown as APIGatewayProxyEventV2;
}

export function makeSqsEvent(bodies: unknown[]): SQSEvent {
  return {
    Records: bodies.map((body, idx) => ({
      messageId: `msg-${idx + 1}`,
      receiptHandle: `handle-${idx + 1}`,
      body: typeof body === 'string' ? body : JSON.stringify(body),
      attributes: {
        ApproximateReceiveCount: '1',
        SentTimestamp: String(Date.now()),
        SenderId: 'sender',
        ApproximateFirstReceiveTimestamp: String(Date.now()),
      },
      messageAttributes: {},
      md5OfBody: 'md5',
      eventSource: 'aws:sqs',
      eventSourceARN: 'arn:aws:sqs:us-east-1:123456789012:omni-url-ingest',
      awsRegion: 'us-east-1',
    })),
  };
}
