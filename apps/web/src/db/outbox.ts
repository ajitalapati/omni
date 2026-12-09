import {
  type Collection,
  type CreateCollectionRequest,
  type CreateUrlItemRequest,
  type Item,
  OMNI_LIMITS,
  type OfflineMutation,
  type ReadingProgress,
  type UpdateCollectionRequest,
  type UpdateItemRequest,
  type UpdateTagRequest,
  canonicalizeUrl,
  newId,
  normalizeTagSlug,
} from '@omni/shared';
import { deriveTitleFromUrl, extractDomain } from '../lib/format';
import type { OmniDatabase, OutboxRecord } from './omni-db';

export function getMutationTargetId(mutation: OfflineMutation): string {
  switch (mutation.type) {
    case 'CREATE_URL':
      return mutation.payload.itemId ?? mutation.mutationId;
    case 'UPDATE_ITEM':
    case 'UPDATE_PROGRESS':
    case 'DELETE_ITEM':
      return mutation.itemId;
    case 'CREATE_COLLECTION':
      return mutation.payload.id ?? mutation.mutationId;
    case 'UPDATE_COLLECTION':
    case 'DELETE_COLLECTION':
      return mutation.collectionId;
    case 'UPDATE_TAG':
    case 'DELETE_TAG':
      return mutation.slug;
  }
}

/**
 * Appends a mutation to the persistent outbox while coalescing redundant updates
 * (e.g. duplicate UPDATE_PROGRESS or UPDATE_ITEM entries for the same entity).
 */
export async function enqueueMutation(
  db: OmniDatabase,
  mutation: OfflineMutation,
): Promise<void> {
  const targetId = getMutationTargetId(mutation);

  await db.transaction('rw', db.outbox, async () => {
    const existingForTarget = await db.outbox
      .where('targetId')
      .equals(targetId)
      .toArray();

    if (mutation.type === 'UPDATE_PROGRESS') {
      const priorProgressIds = existingForTarget
        .filter((row) => row.type === 'UPDATE_PROGRESS')
        .map((row) => row.mutationId);
      if (priorProgressIds.length > 0) {
        await db.outbox.bulkDelete(priorProgressIds);
      }
      await db.outbox.put({
        mutationId: mutation.mutationId,
        type: mutation.type,
        targetId,
        createdAt: mutation.createdAt,
        mutation,
      });
      return;
    }

    if (mutation.type === 'UPDATE_ITEM') {
      const priorUpdate = existingForTarget.find(
        (row) => row.type === 'UPDATE_ITEM',
      );
      if (priorUpdate && priorUpdate.mutation.type === 'UPDATE_ITEM') {
        const merged: OfflineMutation = {
          ...mutation,
          payload: {
            ...priorUpdate.mutation.payload,
            ...mutation.payload,
          },
        };
        await db.outbox.delete(priorUpdate.mutationId);
        await db.outbox.put({
          mutationId: merged.mutationId,
          type: merged.type,
          targetId,
          createdAt: merged.createdAt,
          mutation: merged,
        });
        return;
      }
    }

    if (mutation.type === 'DELETE_ITEM') {
      const obsoleteIds = existingForTarget
        .filter(
          (row) =>
            row.type === 'UPDATE_ITEM' ||
            row.type === 'UPDATE_PROGRESS' ||
            row.type === 'DELETE_ITEM',
        )
        .map((row) => row.mutationId);
      if (obsoleteIds.length > 0) {
        await db.outbox.bulkDelete(obsoleteIds);
      }
    }

    if (mutation.type === 'UPDATE_COLLECTION') {
      const priorCol = existingForTarget.find(
        (row) => row.type === 'UPDATE_COLLECTION',
      );
      if (priorCol && priorCol.mutation.type === 'UPDATE_COLLECTION') {
        const merged: OfflineMutation = {
          ...mutation,
          payload: {
            ...priorCol.mutation.payload,
            ...mutation.payload,
          },
        };
        await db.outbox.delete(priorCol.mutationId);
        await db.outbox.put({
          mutationId: merged.mutationId,
          type: merged.type,
          targetId,
          createdAt: merged.createdAt,
          mutation: merged,
        });
        return;
      }
    }

    if (mutation.type === 'DELETE_COLLECTION') {
      const obsoleteIds = existingForTarget
        .filter(
          (row) =>
            row.type === 'UPDATE_COLLECTION' ||
            row.type === 'DELETE_COLLECTION',
        )
        .map((row) => row.mutationId);
      if (obsoleteIds.length > 0) {
        await db.outbox.bulkDelete(obsoleteIds);
      }
    }

    const record: OutboxRecord = {
      mutationId: mutation.mutationId,
      type: mutation.type,
      targetId,
      createdAt: mutation.createdAt,
      mutation,
    };
    await db.outbox.put(record);
  });
}

export async function listOutboxMutations(
  db: OmniDatabase,
): Promise<OutboxRecord[]> {
  return db.outbox.orderBy('createdAt').toArray();
}

export interface PendingTargets {
  itemIds: Set<string>;
  collectionIds: Set<string>;
  tagSlugs: Set<string>;
}

export async function getPendingTargets(
  db: OmniDatabase,
): Promise<PendingTargets> {
  const rows = await db.outbox.toArray();
  const itemIds = new Set<string>();
  const collectionIds = new Set<string>();
  const tagSlugs = new Set<string>();

  for (const row of rows) {
    switch (row.type) {
      case 'CREATE_URL':
      case 'UPDATE_ITEM':
      case 'UPDATE_PROGRESS':
      case 'DELETE_ITEM':
        itemIds.add(row.targetId);
        break;
      case 'CREATE_COLLECTION':
      case 'UPDATE_COLLECTION':
      case 'DELETE_COLLECTION':
        collectionIds.add(row.targetId);
        break;
      case 'UPDATE_TAG':
      case 'DELETE_TAG':
        tagSlugs.add(row.targetId);
        break;
    }
  }

  return { itemIds, collectionIds, tagSlugs };
}

async function ensureLocalTags(
  db: OmniDatabase,
  userId: string,
  rawTags: string[] | undefined,
  now: string,
): Promise<string[]> {
  if (!rawTags || rawTags.length === 0) return [];
  const slugs: string[] = [];
  for (const raw of rawTags) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    let slug: string;
    try {
      slug = normalizeTagSlug(trimmed);
    } catch {
      continue;
    }
    if (!slugs.includes(slug)) {
      slugs.push(slug);
    }
    const existing = await db.tags.get(slug);
    if (!existing || existing.deletedAt) {
      await db.tags.put({
        slug,
        userId,
        label: trimmed,
        updatedAt: now,
      });
    }
  }
  return slugs;
}

export async function optimisticCreateUrl(
  db: OmniDatabase,
  userId: string,
  input: CreateUrlItemRequest,
): Promise<Item> {
  const now = new Date().toISOString();
  const canonicalUrl = canonicalizeUrl(input.url);
  const itemId = input.itemId ?? newId();

  // Local deduplication if already present and not deleted
  const existingItems = await db.items.toArray();
  const duplicate = existingItems.find(
    (it) => !it.deletedAt && it.canonicalUrl === canonicalUrl,
  );
  if (duplicate) {
    return duplicate;
  }

  const tags = await ensureLocalTags(db, userId, input.tags, now);
  const item: Item = {
    id: itemId,
    userId,
    type: 'URL',
    status: 'INBOX',
    extractionStatus: 'PENDING',
    title: input.title?.trim() || deriveTitleFromUrl(canonicalUrl),
    sourceUrl: input.url.trim(),
    canonicalUrl,
    siteName: extractDomain(canonicalUrl) ?? undefined,
    collectionId: input.collectionId ?? null,
    tags,
    createdAt: now,
    updatedAt: now,
  };

  await db.items.put(item);
  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'CREATE_URL',
    payload: {
      ...input,
      url: input.url.trim(),
      itemId,
      tags: tags.length > 0 ? tags : undefined,
    },
  });

  return item;
}

export async function optimisticUpdateItem(
  db: OmniDatabase,
  itemId: string,
  patch: UpdateItemRequest,
): Promise<Item | null> {
  const existing = await db.items.get(itemId);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextTags =
    patch.tags !== undefined
      ? await ensureLocalTags(db, existing.userId, patch.tags, now)
      : existing.tags;

  const updated: Item = {
    ...existing,
    ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.collectionId !== undefined
      ? { collectionId: patch.collectionId }
      : {}),
    tags: nextTags,
    updatedAt: now,
  };

  await db.items.put(updated);
  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'UPDATE_ITEM',
    itemId,
    payload: {
      ...patch,
      ...(patch.tags !== undefined ? { tags: nextTags } : {}),
    },
  });

  return updated;
}

export async function optimisticUpdateProgress(
  db: OmniDatabase,
  itemId: string,
  progress: ReadingProgress,
): Promise<Item | null> {
  const existing = await db.items.get(itemId);
  if (!existing) return null;

  if (
    existing.progress?.updatedAt &&
    existing.progress.updatedAt > progress.updatedAt
  ) {
    return existing;
  }

  const nextStatus =
    existing.status === 'INBOX' &&
    progress.percent >= OMNI_LIMITS.AUTO_PROMOTE_READING_PERCENT
      ? 'READING'
      : existing.status;

  const updated: Item = {
    ...existing,
    status: nextStatus,
    progress,
    updatedAt: progress.updatedAt,
  };

  await db.items.put(updated);
  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: progress.updatedAt,
    type: 'UPDATE_PROGRESS',
    itemId,
    payload: progress,
  });

  return updated;
}

export async function optimisticDeleteItem(
  db: OmniDatabase,
  itemId: string,
): Promise<void> {
  const existing = await db.items.get(itemId);
  const now = new Date().toISOString();
  if (existing) {
    await db.items.put({
      ...existing,
      deletedAt: now,
      updatedAt: now,
    });
  }
  await Promise.all([
    db.articleBodies.delete(itemId),
    db.pdfBlobs.delete(itemId),
  ]);
  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'DELETE_ITEM',
    itemId,
  });
}

export async function optimisticCreateCollection(
  db: OmniDatabase,
  userId: string,
  input: CreateCollectionRequest,
): Promise<Collection> {
  const now = new Date().toISOString();
  const id = input.id ?? newId();
  const count = await db.collections.count();

  const collection: Collection = {
    id,
    userId,
    name: input.name.trim(),
    icon: input.icon?.trim() || undefined,
    sortOrder: input.sortOrder ?? count,
    createdAt: now,
    updatedAt: now,
  };

  await db.collections.put(collection);
  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'CREATE_COLLECTION',
    payload: {
      id,
      name: collection.name,
      icon: collection.icon,
      sortOrder: collection.sortOrder,
    },
  });

  return collection;
}

export async function optimisticUpdateCollection(
  db: OmniDatabase,
  collectionId: string,
  patch: UpdateCollectionRequest,
): Promise<Collection | null> {
  const existing = await db.collections.get(collectionId);
  if (!existing) return null;

  const now = new Date().toISOString();
  const updated: Collection = {
    ...existing,
    ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
    ...(patch.icon !== undefined ? { icon: patch.icon ?? undefined } : {}),
    ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
    updatedAt: now,
  };

  await db.collections.put(updated);
  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'UPDATE_COLLECTION',
    collectionId,
    payload: patch,
  });

  return updated;
}

export async function optimisticDeleteCollection(
  db: OmniDatabase,
  collectionId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const existing = await db.collections.get(collectionId);
  if (existing) {
    await db.collections.put({
      ...existing,
      deletedAt: now,
      updatedAt: now,
    });
  }

  const affectedItems = await db.items
    .where('collectionId')
    .equals(collectionId)
    .toArray();
  for (const item of affectedItems) {
    await db.items.put({ ...item, collectionId: null, updatedAt: now });
  }

  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'DELETE_COLLECTION',
    collectionId,
  });
}

export async function optimisticUpdateTag(
  db: OmniDatabase,
  slug: string,
  patch: UpdateTagRequest,
): Promise<void> {
  const existing = await db.tags.get(slug);
  if (!existing) return;

  const now = new Date().toISOString();
  await db.tags.put({
    ...existing,
    ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
    ...(patch.color !== undefined ? { color: patch.color ?? undefined } : {}),
    updatedAt: now,
  });

  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'UPDATE_TAG',
    slug,
    payload: patch,
  });
}

export async function optimisticDeleteTag(
  db: OmniDatabase,
  slug: string,
): Promise<void> {
  const now = new Date().toISOString();
  const existing = await db.tags.get(slug);
  if (existing) {
    await db.tags.put({
      ...existing,
      deletedAt: now,
      updatedAt: now,
    });
  }

  const taggedItems = await db.items.where('tags').equals(slug).toArray();
  for (const item of taggedItems) {
    await db.items.put({
      ...item,
      tags: item.tags.filter((t) => t !== slug),
      updatedAt: now,
    });
  }

  await enqueueMutation(db, {
    mutationId: newId(),
    createdAt: now,
    type: 'DELETE_TAG',
    slug,
  });
}
