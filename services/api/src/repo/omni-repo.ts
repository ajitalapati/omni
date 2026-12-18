import {
  BatchGetCommand,
  BatchWriteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type Collection,
  DDB_INDEX_NAMES,
  type ExtractionReason,
  type ExtractionStatus,
  type Highlight,
  type Item,
  type ItemStatus,
  type ItemType,
  OMNI_LIMITS,
  type ReaderPrefs,
  type ReadingProgress,
  type SyncChangeRecord,
  type Tag,
  type UserProfile,
  collectionKey,
  computeSoftDeleteTtl,
  gsi1ItemStatusKey,
  gsi1ItemStatusPk,
  gsi2SyncKey,
  gsi2SyncPk,
  gsi2SyncSinceLowerBound,
  gsi3CollectionKey,
  gsi3CollectionPk,
  hashCanonicalUrl,
  itemKey,
  newId,
  normalizeTagSlug,
  profileKey,
  tagCatalogKey,
  tagItemLinkKey,
  tagItemLinkPk,
  urlDedupKey,
  userPk,
} from '@omni/shared';
import { HttpError, decodeCursor, encodeCursor } from '../lib/http.js';

type RawRecord = Record<string, unknown>;

interface TransactItem {
  Put?: {
    TableName: string;
    Item: RawRecord;
    ConditionExpression?: string;
    ExpressionAttributeNames?: Record<string, string>;
    ExpressionAttributeValues?: Record<string, unknown>;
  };
  Update?: {
    TableName: string;
    Key: Record<string, string>;
    UpdateExpression: string;
    ConditionExpression?: string;
    ExpressionAttributeNames?: Record<string, string>;
    ExpressionAttributeValues?: Record<string, unknown>;
  };
  Delete?: {
    TableName: string;
    Key: Record<string, string>;
    ConditionExpression?: string;
  };
}

const MUTATION_RECEIPT_TTL_DAYS = 30;

function stripDdbKeys<T>(record: RawRecord): T {
  const copy: RawRecord = { ...record };
  delete copy.PK;
  delete copy.SK;
  delete copy.GSI1PK;
  delete copy.GSI1SK;
  delete copy.GSI2PK;
  delete copy.GSI2SK;
  delete copy.GSI3PK;
  delete copy.GSI3SK;
  delete copy.entityType;
  return copy as T;
}

function isConditionalCheckFailed(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'ConditionalCheckFailedException';
}

function isTransactionCanceled(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'TransactionCanceledException';
}

function normalizeUniqueTags(rawTags: readonly string[] | undefined): {
  slugs: string[];
  labelsBySlug: Map<string, string>;
} {
  const labelsBySlug = new Map<string, string>();
  const slugs: string[] = [];
  for (const raw of rawTags ?? []) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const slug = normalizeTagSlug(trimmed);
    if (!labelsBySlug.has(slug)) {
      labelsBySlug.set(slug, trimmed);
      slugs.push(slug);
    }
  }
  return { slugs, labelsBySlug };
}

export interface CreateUrlItemParams {
  itemId?: string;
  sourceUrl: string;
  canonicalUrl: string;
  urlHash: string;
  title: string;
  siteName?: string;
  collectionId?: string | null;
  tags?: string[];
  now?: string;
}

export interface CreatePdfItemParams {
  itemId?: string;
  title: string;
  fileSizeBytes: number;
  pdfS3Key: string;
  collectionId?: string | null;
  tags?: string[];
  now?: string;
}

export interface ListItemsParams {
  status?: ItemStatus;
  collectionId?: string;
  tag?: string;
  limit: number;
  cursor?: string;
}

export interface UpdateItemParams {
  title?: string;
  status?: ItemStatus;
  collectionId?: string | null;
  tags?: string[];
  now?: string;
}

export interface UpdateItemExtractionParams {
  type?: ItemType;
  extractionStatus: ExtractionStatus;
  extractionReason?: ExtractionReason | null;
  title?: string;
  canonicalUrl?: string;
  author?: string;
  siteName?: string;
  excerpt?: string;
  wordCount?: number;
  estimatedReadMinutes?: number;
  fileSizeBytes?: number;
  pageCount?: number;
  contentS3Key?: string;
  textS3Key?: string;
  pdfS3Key?: string;
  contentHash?: string;
  now?: string;
}

export interface OmniRepo {
  getProfile(userId: string): Promise<UserProfile | null>;
  upsertProfile(
    userId: string,
    email: string,
    readerPrefsPatch: Partial<ReaderPrefs>,
    now?: string,
  ): Promise<UserProfile>;

  getItem(userId: string, itemId: string): Promise<Item | null>;
  findActiveItemByUrlHash(userId: string, urlHash: string): Promise<Item | null>;
  createUrlItem(
    userId: string,
    params: CreateUrlItemParams,
  ): Promise<{ item: Item; deduplicated: boolean }>;
  createPdfItem(userId: string, params: CreatePdfItemParams): Promise<Item>;
  listItems(
    userId: string,
    params: ListItemsParams,
  ): Promise<{ items: Item[]; nextCursor: string | null }>;
  updateItem(
    userId: string,
    itemId: string,
    params: UpdateItemParams,
  ): Promise<Item>;
  updateItemExtraction(
    userId: string,
    itemId: string,
    params: UpdateItemExtractionParams,
  ): Promise<Item>;
  updateProgress(
    userId: string,
    itemId: string,
    progress: ReadingProgress,
    now?: string,
  ): Promise<{ item: Item; applied: boolean }>;
  softDeleteItem(
    userId: string,
    itemId: string,
    now?: string,
  ): Promise<{ item: Item; deletedAt: string }>;

  listCollections(userId: string): Promise<Collection[]>;
  createCollection(
    userId: string,
    input: { id?: string; name: string; icon?: string; sortOrder?: number },
    now?: string,
  ): Promise<Collection>;
  updateCollection(
    userId: string,
    collectionId: string,
    patch: { name?: string; icon?: string | null; sortOrder?: number },
    now?: string,
  ): Promise<Collection>;
  softDeleteCollection(
    userId: string,
    collectionId: string,
    now?: string,
  ): Promise<{ collectionId: string; deletedAt: string }>;

  listTags(userId: string): Promise<Tag[]>;
  upsertTag(
    userId: string,
    input: { label: string; slug?: string; color?: string },
    now?: string,
  ): Promise<Tag>;
  updateTag(
    userId: string,
    slug: string,
    patch: { label?: string; color?: string | null },
    now?: string,
  ): Promise<Tag>;
  softDeleteTag(
    userId: string,
    slug: string,
    now?: string,
  ): Promise<{ slug: string; deletedAt: string }>;

  querySyncChanges(
    userId: string,
    params: { since?: string; cursor?: string; limit: number },
  ): Promise<{ changes: SyncChangeRecord[]; nextCursor: string | null }>;

  claimMutationReceipt(
    userId: string,
    mutationId: string,
    now?: string,
  ): Promise<boolean>;
}

export class DynamoOmniRepo implements OmniRepo {
  constructor(
    private readonly ddb: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  private async ensureTagCatalogEntries(
    userId: string,
    labelsBySlug: Map<string, string>,
    now: string,
  ): Promise<void> {
    for (const [slug, label] of labelsBySlug.entries()) {
      const tag: Tag = {
        slug,
        userId,
        label,
        updatedAt: now,
      };
      try {
        await this.ddb.send(
          new PutCommand({
            TableName: this.tableName,
            Item: {
              ...tagCatalogKey(userId, slug),
              ...gsi2SyncKey(userId, now, 'TAG', slug),
              entityType: 'TAG',
              ...tag,
            },
            ConditionExpression:
              'attribute_not_exists(PK) OR attribute_exists(deletedAt)',
          }),
        );
      } catch (err) {
        if (!isConditionalCheckFailed(err)) {
          throw err;
        }
      }
    }
  }

  private async executeTransactWrite(items: TransactItem[]): Promise<void> {
    if (items.length === 0) return;
    if (items.length <= 100) {
      await this.ddb.send(
        new TransactWriteCommand({
          TransactItems: items,
        }),
      );
      return;
    }

    const head = items.slice(0, 100);
    const tail = items.slice(100);
    await this.ddb.send(new TransactWriteCommand({ TransactItems: head }));
    for (let i = 0; i < tail.length; i += 100) {
      await this.ddb.send(
        new TransactWriteCommand({
          TransactItems: tail.slice(i, i + 100),
        }),
      );
    }
  }

  async getProfile(userId: string): Promise<UserProfile | null> {
    const res = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: profileKey(userId),
      }),
    );
    if (!res.Item) return null;
    return stripDdbKeys<UserProfile>(res.Item as RawRecord);
  }

  async upsertProfile(
    userId: string,
    email: string,
    readerPrefsPatch: Partial<ReaderPrefs>,
    now: string = new Date().toISOString(),
  ): Promise<UserProfile> {
    const existing = await this.getProfile(userId);
    const mergedPrefs: ReaderPrefs = {
      fontFamily:
        readerPrefsPatch.fontFamily ??
        existing?.readerPrefs?.fontFamily ??
        'serif',
      fontSizePx:
        readerPrefsPatch.fontSizePx ?? existing?.readerPrefs?.fontSizePx ?? 18,
      lineHeight:
        readerPrefsPatch.lineHeight ?? existing?.readerPrefs?.lineHeight ?? 1.65,
      contentWidth:
        readerPrefsPatch.contentWidth ??
        existing?.readerPrefs?.contentWidth ??
        'medium',
      theme: readerPrefsPatch.theme ?? existing?.readerPrefs?.theme ?? 'system',
      pdfInvertDarkMode:
        readerPrefsPatch.pdfInvertDarkMode ??
        existing?.readerPrefs?.pdfInvertDarkMode ??
        false,
      bionicReading:
        readerPrefsPatch.bionicReading ??
        existing?.readerPrefs?.bionicReading ??
        false,
    };

    const profile: UserProfile = {
      userId,
      email: existing?.email ?? email,
      readerPrefs: mergedPrefs,
      storageBytesUsed: existing?.storageBytesUsed ?? 0,
      updatedAt: now,
    };

    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...profileKey(userId),
          ...gsi2SyncKey(userId, now, 'PROFILE', userId),
          entityType: 'PROFILE',
          ...profile,
        },
      }),
    );

    return profile;
  }

  async getItem(userId: string, itemId: string): Promise<Item | null> {
    const res = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: itemKey(userId, itemId),
      }),
    );
    if (!res.Item) return null;
    return stripDdbKeys<Item>(res.Item as RawRecord);
  }

  async findActiveItemByUrlHash(
    userId: string,
    urlHash: string,
  ): Promise<Item | null> {
    const dedup = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: urlDedupKey(userId, urlHash),
      }),
    );
    const existingItemId = dedup.Item?.itemId;
    if (typeof existingItemId !== 'string') return null;

    const item = await this.getItem(userId, existingItemId);
    if (!item || item.deletedAt) return null;
    return item;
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
    const { slugs, labelsBySlug } = normalizeUniqueTags(params.tags);

    if (labelsBySlug.size > 0) {
      await this.ensureTagCatalogEntries(userId, labelsBySlug, now);
    }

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
      tags: slugs,
      createdAt: now,
      updatedAt: now,
    };

    const ddbItem: RawRecord = {
      ...itemKey(userId, id),
      ...gsi1ItemStatusKey(userId, item.status, now, id),
      ...gsi2SyncKey(userId, now, 'ITEM', id),
      ...(item.collectionId
        ? gsi3CollectionKey(userId, item.collectionId, now, id)
        : {}),
      entityType: 'ITEM',
      ...item,
    };

    const transactItems: TransactItem[] = [
      {
        Put: {
          TableName: this.tableName,
          Item: ddbItem,
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: {
            ...urlDedupKey(userId, params.urlHash),
            entityType: 'URL_DEDUP',
            itemId: id,
            canonicalUrl: params.canonicalUrl,
            createdAt: now,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      ...slugs.map((slug) => ({
        Put: {
          TableName: this.tableName,
          Item: {
            ...tagItemLinkKey(userId, slug, now, id),
            entityType: 'TAG_ITEM_LINK',
            itemId: id,
            tagSlug: slug,
            createdAt: now,
          },
        },
      })),
    ];

    try {
      await this.executeTransactWrite(transactItems);
      return { item, deduplicated: false };
    } catch (err) {
      if (isTransactionCanceled(err)) {
        const raced = await this.findActiveItemByUrlHash(
          userId,
          params.urlHash,
        );
        if (raced) {
          return { item: raced, deduplicated: true };
        }
        const existingById = await this.getItem(userId, id);
        if (existingById && !existingById.deletedAt) {
          return { item: existingById, deduplicated: true };
        }
      }
      throw err;
    }
  }

  async createPdfItem(
    userId: string,
    params: CreatePdfItemParams,
  ): Promise<Item> {
    const now = params.now ?? new Date().toISOString();
    const id = params.itemId ?? newId();
    const { slugs, labelsBySlug } = normalizeUniqueTags(params.tags);

    if (labelsBySlug.size > 0) {
      await this.ensureTagCatalogEntries(userId, labelsBySlug, now);
    }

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
      tags: slugs,
      createdAt: now,
      updatedAt: now,
    };

    const ddbItem: RawRecord = {
      ...itemKey(userId, id),
      ...gsi1ItemStatusKey(userId, item.status, now, id),
      ...gsi2SyncKey(userId, now, 'ITEM', id),
      ...(item.collectionId
        ? gsi3CollectionKey(userId, item.collectionId, now, id)
        : {}),
      entityType: 'ITEM',
      ...item,
    };

    const transactItems: TransactItem[] = [
      {
        Put: {
          TableName: this.tableName,
          Item: ddbItem,
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      ...slugs.map((slug) => ({
        Put: {
          TableName: this.tableName,
          Item: {
            ...tagItemLinkKey(userId, slug, now, id),
            entityType: 'TAG_ITEM_LINK',
            itemId: id,
            tagSlug: slug,
            createdAt: now,
          },
        },
      })),
    ];

    await this.executeTransactWrite(transactItems);
    return item;
  }

  async listItems(
    userId: string,
    params: ListItemsParams,
  ): Promise<{ items: Item[]; nextCursor: string | null }> {
    const exclusiveStartKey = decodeCursor(params.cursor);

    if (params.tag) {
      const normalizedTag = normalizeTagSlug(params.tag);
      const linkQuery = await this.ddb.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: {
            ':pk': tagItemLinkPk(userId, normalizedTag),
          },
          ScanIndexForward: false,
          Limit: params.limit,
          ExclusiveStartKey: exclusiveStartKey,
        }),
      );

      const orderedIds = (linkQuery.Items ?? [])
        .map((row) => row.itemId)
        .filter((id): id is string => typeof id === 'string');

      if (orderedIds.length === 0) {
        return {
          items: [],
          nextCursor: encodeCursor(
            linkQuery.LastEvaluatedKey as Record<string, unknown> | undefined,
          ),
        };
      }

      const itemsById = new Map<string, Item>();
      for (let i = 0; i < orderedIds.length; i += 100) {
        const chunk = orderedIds.slice(i, i + 100);
        const batch = await this.ddb.send(
          new BatchGetCommand({
            RequestItems: {
              [this.tableName]: {
                Keys: chunk.map((id) => itemKey(userId, id)),
              },
            },
          }),
        );
        const rows = batch.Responses?.[this.tableName] ?? [];
        for (const row of rows) {
          const item = stripDdbKeys<Item>(row as RawRecord);
          if (!item.deletedAt) {
            itemsById.set(item.id, item);
          }
        }
      }

      const items = orderedIds
        .map((id) => itemsById.get(id))
        .filter((item): item is Item => {
          if (!item) return false;
          if (params.status && item.status !== params.status) return false;
          if (params.collectionId && item.collectionId !== params.collectionId) {
            return false;
          }
          return true;
        });

      return {
        items,
        nextCursor: encodeCursor(
          linkQuery.LastEvaluatedKey as Record<string, unknown> | undefined,
        ),
      };
    }

    if (params.collectionId) {
      const res = await this.ddb.send(
        new QueryCommand({
          TableName: this.tableName,
          IndexName: DDB_INDEX_NAMES.GSI3,
          KeyConditionExpression: 'GSI3PK = :pk',
          ExpressionAttributeValues: {
            ':pk': gsi3CollectionPk(userId, params.collectionId),
          },
          ScanIndexForward: false,
          Limit: params.limit,
          ExclusiveStartKey: exclusiveStartKey,
        }),
      );
      const items = (res.Items ?? [])
        .map((row) => stripDdbKeys<Item>(row as RawRecord))
        .filter(
          (item) =>
            !item.deletedAt &&
            (!params.status || item.status === params.status),
        );

      return {
        items,
        nextCursor: encodeCursor(
          res.LastEvaluatedKey as Record<string, unknown> | undefined,
        ),
      };
    }

    if (params.status) {
      const res = await this.ddb.send(
        new QueryCommand({
          TableName: this.tableName,
          IndexName: DDB_INDEX_NAMES.GSI1,
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: {
            ':pk': gsi1ItemStatusPk(userId, params.status),
          },
          ScanIndexForward: false,
          Limit: params.limit,
          ExclusiveStartKey: exclusiveStartKey,
        }),
      );
      const items = (res.Items ?? [])
        .map((row) => stripDdbKeys<Item>(row as RawRecord))
        .filter((item) => !item.deletedAt);

      return {
        items,
        nextCursor: encodeCursor(
          res.LastEvaluatedKey as Record<string, unknown> | undefined,
        ),
      };
    }

    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        FilterExpression: 'attribute_not_exists(deletedAt)',
        ExpressionAttributeValues: {
          ':pk': userPk(userId),
          ':prefix': 'ITEM#',
        },
        ScanIndexForward: false,
        Limit: params.limit,
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );

    const items = (res.Items ?? []).map((row) =>
      stripDdbKeys<Item>(row as RawRecord),
    );
    return {
      items,
      nextCursor: encodeCursor(
        res.LastEvaluatedKey as Record<string, unknown> | undefined,
      ),
    };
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
    const nextStatus = params.status ?? existing.status;
    const nextTitle = params.title ?? existing.title;
    const nextCollectionId =
      params.collectionId === undefined
        ? (existing.collectionId ?? null)
        : params.collectionId;

    let nextTags = existing.tags;
    let addedTags: string[] = [];
    let removedTags: string[] = [];

    if (params.tags !== undefined) {
      const normalized = normalizeUniqueTags(params.tags);
      nextTags = normalized.slugs;

      const prevSet = new Set(existing.tags);
      const nextSet = new Set(nextTags);
      addedTags = nextTags.filter((slug) => !prevSet.has(slug));
      removedTags = existing.tags.filter((slug) => !nextSet.has(slug));

      if (addedTags.length > 0) {
        const addedLabels = new Map<string, string>();
        for (const slug of addedTags) {
          addedLabels.set(slug, normalized.labelsBySlug.get(slug) ?? slug);
        }
        await this.ensureTagCatalogEntries(userId, addedLabels, now);
      }
    }

    const setParts: string[] = [
      'title = :title',
      '#status = :status',
      'tags = :tags',
      'updatedAt = :updatedAt',
      'GSI1PK = :gsi1pk',
      'GSI1SK = :gsi1sk',
      'GSI2PK = :gsi2pk',
      'GSI2SK = :gsi2sk',
    ];
    const removeParts: string[] = [];

    const gsi1 = gsi1ItemStatusKey(
      userId,
      nextStatus,
      existing.createdAt,
      itemId,
    );
    const gsi2 = gsi2SyncKey(userId, now, 'ITEM', itemId);

    const exprNames: Record<string, string> = {
      '#status': 'status',
    };
    const exprValues: Record<string, unknown> = {
      ':title': nextTitle,
      ':status': nextStatus,
      ':tags': nextTags,
      ':updatedAt': now,
      ':gsi1pk': gsi1.GSI1PK,
      ':gsi1sk': gsi1.GSI1SK,
      ':gsi2pk': gsi2.GSI2PK,
      ':gsi2sk': gsi2.GSI2SK,
    };

    if (nextCollectionId) {
      const gsi3 = gsi3CollectionKey(
        userId,
        nextCollectionId,
        existing.createdAt,
        itemId,
      );
      setParts.push(
        'collectionId = :collectionId',
        'GSI3PK = :gsi3pk',
        'GSI3SK = :gsi3sk',
      );
      exprValues[':collectionId'] = nextCollectionId;
      exprValues[':gsi3pk'] = gsi3.GSI3PK;
      exprValues[':gsi3sk'] = gsi3.GSI3SK;
    } else {
      removeParts.push('collectionId', 'GSI3PK', 'GSI3SK');
    }

    const updateExpression = [
      `SET ${setParts.join(', ')}`,
      removeParts.length > 0 ? `REMOVE ${removeParts.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const transactItems: TransactItem[] = [
      {
        Update: {
          TableName: this.tableName,
          Key: itemKey(userId, itemId) as unknown as Record<string, string>,
          UpdateExpression: updateExpression,
          ConditionExpression:
            'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
          ExpressionAttributeNames: exprNames,
          ExpressionAttributeValues: exprValues,
        },
      },
      ...addedTags.map((slug) => ({
        Put: {
          TableName: this.tableName,
          Item: {
            ...tagItemLinkKey(userId, slug, existing.createdAt, itemId),
            entityType: 'TAG_ITEM_LINK',
            itemId,
            tagSlug: slug,
            createdAt: existing.createdAt,
          },
        },
      })),
      ...removedTags.map((slug) => ({
        Delete: {
          TableName: this.tableName,
          Key: tagItemLinkKey(
            userId,
            slug,
            existing.createdAt,
            itemId,
          ) as unknown as Record<string, string>,
        },
      })),
    ];

    await this.executeTransactWrite(transactItems);

    const updated: Item = {
      ...existing,
      title: nextTitle,
      status: nextStatus,
      tags: nextTags,
      updatedAt: now,
    };
    if (nextCollectionId) {
      updated.collectionId = nextCollectionId;
    } else {
      delete updated.collectionId;
    }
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
    const gsi2 = gsi2SyncKey(userId, now, 'ITEM', itemId);

    const setParts: string[] = [
      'extractionStatus = :extractionStatus',
      'updatedAt = :updatedAt',
      'GSI2PK = :gsi2pk',
      'GSI2SK = :gsi2sk',
    ];
    const removeParts: string[] = [];
    const exprNames: Record<string, string> = {};
    const exprValues: Record<string, unknown> = {
      ':extractionStatus': params.extractionStatus,
      ':updatedAt': now,
      ':gsi2pk': gsi2.GSI2PK,
      ':gsi2sk': gsi2.GSI2SK,
    };

    const setOptional = (
      attr: string,
      value: unknown,
      alias?: string,
    ): void => {
      if (value === undefined) return;
      const lhs = alias ?? attr;
      if (alias) {
        exprNames[alias] = attr;
      }
      const placeholder = `:${attr}`;
      setParts.push(`${lhs} = ${placeholder}`);
      exprValues[placeholder] = value;
    };

    if (params.extractionReason === null) {
      removeParts.push('extractionReason');
    } else {
      setOptional('extractionReason', params.extractionReason);
    }

    setOptional('type', params.type, '#type');
    setOptional('title', params.title);
    setOptional('canonicalUrl', params.canonicalUrl);
    setOptional('author', params.author);
    setOptional('siteName', params.siteName);
    setOptional('excerpt', params.excerpt);
    setOptional('wordCount', params.wordCount);
    setOptional('estimatedReadMinutes', params.estimatedReadMinutes);
    setOptional('fileSizeBytes', params.fileSizeBytes);
    setOptional('pageCount', params.pageCount);
    setOptional('contentS3Key', params.contentS3Key);
    setOptional('textS3Key', params.textS3Key);
    setOptional('pdfS3Key', params.pdfS3Key);
    setOptional('contentHash', params.contentHash);

    const updateExpression = [
      `SET ${setParts.join(', ')}`,
      removeParts.length > 0 ? `REMOVE ${removeParts.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const res = await this.ddb.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: itemKey(userId, itemId),
        UpdateExpression: updateExpression,
        ConditionExpression:
          'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
        ...(Object.keys(exprNames).length > 0
          ? { ExpressionAttributeNames: exprNames }
          : {}),
        ExpressionAttributeValues: exprValues,
        ReturnValues: 'ALL_NEW',
      }),
    );

    return stripDdbKeys<Item>((res.Attributes ?? {}) as RawRecord);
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

    const shouldPromote =
      existing.status === 'INBOX' &&
      progress.percent >= OMNI_LIMITS.AUTO_PROMOTE_READING_PERCENT;
    const nextStatus: ItemStatus = shouldPromote ? 'READING' : existing.status;

    const gsi1 = gsi1ItemStatusKey(
      userId,
      nextStatus,
      existing.createdAt,
      itemId,
    );
    const gsi2 = gsi2SyncKey(userId, now, 'ITEM', itemId);

    try {
      const res = await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: itemKey(userId, itemId),
          UpdateExpression:
            'SET progress = :progress, #status = :status, updatedAt = :updatedAt, GSI1PK = :gsi1pk, GSI1SK = :gsi1sk, GSI2PK = :gsi2pk, GSI2SK = :gsi2sk',
          ConditionExpression:
            'attribute_exists(PK) AND attribute_not_exists(deletedAt) AND (attribute_not_exists(progress.updatedAt) OR progress.updatedAt <= :progressUpdatedAt)',
          ExpressionAttributeNames: {
            '#status': 'status',
          },
          ExpressionAttributeValues: {
            ':progress': progress,
            ':status': nextStatus,
            ':updatedAt': now,
            ':gsi1pk': gsi1.GSI1PK,
            ':gsi1sk': gsi1.GSI1SK,
            ':gsi2pk': gsi2.GSI2PK,
            ':gsi2sk': gsi2.GSI2SK,
            ':progressUpdatedAt': progress.updatedAt,
          },
          ReturnValues: 'ALL_NEW',
        }),
      );

      return {
        item: stripDdbKeys<Item>((res.Attributes ?? {}) as RawRecord),
        applied: true,
      };
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        const latest = await this.getItem(userId, itemId);
        if (!latest || latest.deletedAt) {
          throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
        }
        return { item: latest, applied: false };
      }
      throw err;
    }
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

    const ttl = computeSoftDeleteTtl(now);
    const gsi2 = gsi2SyncKey(userId, now, 'ITEM', itemId);

    const transactItems: TransactItem[] = [
      {
        Update: {
          TableName: this.tableName,
          Key: itemKey(userId, itemId) as unknown as Record<string, string>,
          UpdateExpression:
            'SET deletedAt = :deletedAt, updatedAt = :updatedAt, #ttl = :ttl, GSI2PK = :gsi2pk, GSI2SK = :gsi2sk REMOVE GSI1PK, GSI1SK, GSI3PK, GSI3SK',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':deletedAt': now,
            ':updatedAt': now,
            ':ttl': ttl,
            ':gsi2pk': gsi2.GSI2PK,
            ':gsi2sk': gsi2.GSI2SK,
          },
        },
      },
      ...existing.tags.map((slug) => ({
        Delete: {
          TableName: this.tableName,
          Key: tagItemLinkKey(
            userId,
            slug,
            existing.createdAt,
            itemId,
          ) as unknown as Record<string, string>,
        },
      })),
    ];

    if (existing.canonicalUrl) {
      const { urlHash } = await hashCanonicalUrl(existing.canonicalUrl);
      transactItems.push({
        Delete: {
          TableName: this.tableName,
          Key: urlDedupKey(userId, urlHash) as unknown as Record<string, string>,
        },
      });
    }

    await this.executeTransactWrite(transactItems);

    return {
      item: {
        ...existing,
        deletedAt: now,
        updatedAt: now,
        ttl,
      },
      deletedAt: now,
    };
  }

  async listCollections(userId: string): Promise<Collection[]> {
    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': userPk(userId),
          ':prefix': 'COL#',
        },
      }),
    );

    return (res.Items ?? [])
      .map((row) => stripDdbKeys<Collection>(row as RawRecord))
      .filter((col) => !col.deletedAt)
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
    const collection: Collection = {
      id,
      userId,
      name: input.name,
      ...(input.icon ? { icon: input.icon } : {}),
      sortOrder: input.sortOrder ?? 0,
      createdAt: now,
      updatedAt: now,
    };

    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...collectionKey(userId, id),
          ...gsi2SyncKey(userId, now, 'COLLECTION', id),
          entityType: 'COLLECTION',
          ...collection,
        },
      }),
    );

    return collection;
  }

  async updateCollection(
    userId: string,
    collectionId: string,
    patch: { name?: string; icon?: string | null; sortOrder?: number },
    now: string = new Date().toISOString(),
  ): Promise<Collection> {
    const gsi2 = gsi2SyncKey(userId, now, 'COLLECTION', collectionId);
    const setParts: string[] = [
      'updatedAt = :updatedAt',
      'GSI2PK = :gsi2pk',
      'GSI2SK = :gsi2sk',
    ];
    const removeParts: string[] = [];
    const exprNames: Record<string, string> = {};
    const exprValues: Record<string, unknown> = {
      ':updatedAt': now,
      ':gsi2pk': gsi2.GSI2PK,
      ':gsi2sk': gsi2.GSI2SK,
    };

    if (patch.name !== undefined) {
      setParts.push('#name = :name');
      exprNames['#name'] = 'name';
      exprValues[':name'] = patch.name;
    }
    if (patch.sortOrder !== undefined) {
      setParts.push('sortOrder = :sortOrder');
      exprValues[':sortOrder'] = patch.sortOrder;
    }
    if (patch.icon === null) {
      removeParts.push('icon');
    } else if (patch.icon !== undefined) {
      setParts.push('icon = :icon');
      exprValues[':icon'] = patch.icon;
    }

    const updateExpression = [
      `SET ${setParts.join(', ')}`,
      removeParts.length > 0 ? `REMOVE ${removeParts.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const res = await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: collectionKey(userId, collectionId),
          UpdateExpression: updateExpression,
          ConditionExpression:
            'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
          ...(Object.keys(exprNames).length > 0
            ? { ExpressionAttributeNames: exprNames }
            : {}),
          ExpressionAttributeValues: exprValues,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return stripDdbKeys<Collection>((res.Attributes ?? {}) as RawRecord);
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new HttpError(
          404,
          'NOT_FOUND',
          `Collection ${collectionId} not found`,
        );
      }
      throw err;
    }
  }

  async softDeleteCollection(
    userId: string,
    collectionId: string,
    now: string = new Date().toISOString(),
  ): Promise<{ collectionId: string; deletedAt: string }> {
    const ttl = computeSoftDeleteTtl(now);
    const gsi2 = gsi2SyncKey(userId, now, 'COLLECTION', collectionId);

    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: collectionKey(userId, collectionId),
          UpdateExpression:
            'SET deletedAt = :deletedAt, updatedAt = :updatedAt, #ttl = :ttl, GSI2PK = :gsi2pk, GSI2SK = :gsi2sk',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':deletedAt': now,
            ':updatedAt': now,
            ':ttl': ttl,
            ':gsi2pk': gsi2.GSI2PK,
            ':gsi2sk': gsi2.GSI2SK,
          },
        }),
      );
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new HttpError(
          404,
          'NOT_FOUND',
          `Collection ${collectionId} not found`,
        );
      }
      throw err;
    }

    return { collectionId, deletedAt: now };
  }

  async listTags(userId: string): Promise<Tag[]> {
    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': userPk(userId),
          ':prefix': 'TAG#',
        },
      }),
    );

    return (res.Items ?? [])
      .map((row) => stripDdbKeys<Tag>(row as RawRecord))
      .filter((tag) => !tag.deletedAt)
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

    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...tagCatalogKey(userId, slug),
          ...gsi2SyncKey(userId, now, 'TAG', slug),
          entityType: 'TAG',
          ...tag,
        },
      }),
    );

    return tag;
  }

  async updateTag(
    userId: string,
    rawSlug: string,
    patch: { label?: string; color?: string | null },
    now: string = new Date().toISOString(),
  ): Promise<Tag> {
    const slug = normalizeTagSlug(rawSlug);
    const gsi2 = gsi2SyncKey(userId, now, 'TAG', slug);
    const setParts: string[] = [
      'updatedAt = :updatedAt',
      'GSI2PK = :gsi2pk',
      'GSI2SK = :gsi2sk',
    ];
    const removeParts: string[] = [];
    const exprNames: Record<string, string> = {};
    const exprValues: Record<string, unknown> = {
      ':updatedAt': now,
      ':gsi2pk': gsi2.GSI2PK,
      ':gsi2sk': gsi2.GSI2SK,
    };

    if (patch.label !== undefined) {
      setParts.push('#label = :label');
      exprNames['#label'] = 'label';
      exprValues[':label'] = patch.label;
    }
    if (patch.color === null) {
      removeParts.push('color');
    } else if (patch.color !== undefined) {
      setParts.push('color = :color');
      exprValues[':color'] = patch.color;
    }

    const updateExpression = [
      `SET ${setParts.join(', ')}`,
      removeParts.length > 0 ? `REMOVE ${removeParts.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const res = await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: tagCatalogKey(userId, slug),
          UpdateExpression: updateExpression,
          ConditionExpression:
            'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
          ...(Object.keys(exprNames).length > 0
            ? { ExpressionAttributeNames: exprNames }
            : {}),
          ExpressionAttributeValues: exprValues,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return stripDdbKeys<Tag>((res.Attributes ?? {}) as RawRecord);
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new HttpError(404, 'NOT_FOUND', `Tag ${slug} not found`);
      }
      throw err;
    }
  }

  async softDeleteTag(
    userId: string,
    rawSlug: string,
    now: string = new Date().toISOString(),
  ): Promise<{ slug: string; deletedAt: string }> {
    const slug = normalizeTagSlug(rawSlug);
    const ttl = computeSoftDeleteTtl(now);
    const gsi2 = gsi2SyncKey(userId, now, 'TAG', slug);

    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: tagCatalogKey(userId, slug),
          UpdateExpression:
            'SET deletedAt = :deletedAt, updatedAt = :updatedAt, #ttl = :ttl, GSI2PK = :gsi2pk, GSI2SK = :gsi2sk',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':deletedAt': now,
            ':updatedAt': now,
            ':ttl': ttl,
            ':gsi2pk': gsi2.GSI2PK,
            ':gsi2sk': gsi2.GSI2SK,
          },
        }),
      );
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new HttpError(404, 'NOT_FOUND', `Tag ${slug} not found`);
      }
      throw err;
    }

    let lastKey: Record<string, unknown> | undefined;
    do {
      const linkPage = await this.ddb.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: {
            ':pk': tagItemLinkPk(userId, slug),
          },
          ExclusiveStartKey: lastKey,
        }),
      );
      const links = linkPage.Items ?? [];
      for (let i = 0; i < links.length; i += 25) {
        const batch = links.slice(i, i + 25);
        await this.ddb.send(
          new BatchWriteCommand({
            RequestItems: {
              [this.tableName]: batch.map((link) => ({
                DeleteRequest: {
                  Key: {
                    PK: String(link.PK),
                    SK: String(link.SK),
                  },
                },
              })),
            },
          }),
        );
      }
      lastKey = linkPage.LastEvaluatedKey as
        | Record<string, unknown>
        | undefined;
    } while (lastKey);

    return { slug, deletedAt: now };
  }

  async querySyncChanges(
    userId: string,
    params: { since?: string; cursor?: string; limit: number },
  ): Promise<{ changes: SyncChangeRecord[]; nextCursor: string | null }> {
    const exclusiveStartKey = decodeCursor(params.cursor);
    const hasSince = Boolean(params.since);

    const res = await this.ddb.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: DDB_INDEX_NAMES.GSI2,
        KeyConditionExpression: hasSince
          ? 'GSI2PK = :pk AND GSI2SK > :since'
          : 'GSI2PK = :pk',
        ExpressionAttributeValues: {
          ':pk': gsi2SyncPk(userId),
          ...(params.since
            ? { ':since': gsi2SyncSinceLowerBound(params.since) }
            : {}),
        },
        ScanIndexForward: true,
        Limit: params.limit,
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );

    const changes: SyncChangeRecord[] = [];
    for (const row of res.Items ?? []) {
      const raw = row as RawRecord;
      const entityType = raw.entityType;
      if (entityType === 'ITEM') {
        changes.push({ entityType: 'ITEM', entity: stripDdbKeys<Item>(raw) });
      } else if (entityType === 'COLLECTION') {
        changes.push({
          entityType: 'COLLECTION',
          entity: stripDdbKeys<Collection>(raw),
        });
      } else if (entityType === 'TAG') {
        changes.push({ entityType: 'TAG', entity: stripDdbKeys<Tag>(raw) });
      } else if (entityType === 'HIGHLIGHT') {
        changes.push({
          entityType: 'HIGHLIGHT',
          entity: stripDdbKeys<Highlight>(raw),
        });
      } else if (entityType === 'PROFILE') {
        changes.push({
          entityType: 'PROFILE',
          entity: stripDdbKeys<UserProfile>(raw),
        });
      }
    }

    return {
      changes,
      nextCursor: encodeCursor(
        res.LastEvaluatedKey as Record<string, unknown> | undefined,
      ),
    };
  }

  async claimMutationReceipt(
    userId: string,
    mutationId: string,
    now: string = new Date().toISOString(),
  ): Promise<boolean> {
    try {
      await this.ddb.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            PK: userPk(userId),
            SK: `MUT#${mutationId}`,
            mutationId,
            processedAt: now,
            ttl: computeSoftDeleteTtl(now, MUTATION_RECEIPT_TTL_DAYS),
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return true;
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        return false;
      }
      throw err;
    }
  }
}
