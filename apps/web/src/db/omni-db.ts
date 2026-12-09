import type {
  Collection,
  Item,
  OfflineMutation,
  Tag,
  UserProfile,
} from '@omni/shared';
import Dexie, { type EntityTable } from 'dexie';

export interface ArticleBodyRecord {
  itemId: string;
  html: string;
  contentHash: string | null;
  cachedAt: string;
  sizeBytes: number;
}

export interface PdfBlobRecord {
  itemId: string;
  blob: Blob;
  sizeBytes: number;
  pinned: boolean;
  lastAccessedAt: string;
}

export interface OutboxRecord {
  mutationId: string;
  type: OfflineMutation['type'];
  targetId: string;
  createdAt: string;
  mutation: OfflineMutation;
}

export interface SyncMetaRecord {
  key: 'lastSyncedAt' | 'activeUserId' | 'lastSyncAt' | 'lastSyncError';
  value: string;
}

export class OmniDatabase extends Dexie {
  items!: EntityTable<Item, 'id'>;
  collections!: EntityTable<Collection, 'id'>;
  tags!: EntityTable<Tag, 'slug'>;
  profile!: EntityTable<UserProfile, 'userId'>;
  articleBodies!: EntityTable<ArticleBodyRecord, 'itemId'>;
  pdfBlobs!: EntityTable<PdfBlobRecord, 'itemId'>;
  outbox!: EntityTable<OutboxRecord, 'mutationId'>;
  syncMeta!: EntityTable<SyncMetaRecord, 'key'>;

  constructor(name = 'omni-library-v1') {
    super(name);
    this.version(1).stores({
      items: '&id, status, collectionId, updatedAt, createdAt, *tags',
      collections: '&id, sortOrder, updatedAt',
      tags: '&slug, updatedAt',
      profile: '&userId',
      articleBodies: '&itemId, cachedAt',
      pdfBlobs: '&itemId, pinned, lastAccessedAt',
      outbox: '&mutationId, type, targetId, createdAt',
      syncMeta: '&key',
    });
  }
}

export const omniDb = new OmniDatabase();

export async function clearUserDatabase(
  db: OmniDatabase = omniDb,
): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.items,
      db.collections,
      db.tags,
      db.profile,
      db.articleBodies,
      db.pdfBlobs,
      db.outbox,
      db.syncMeta,
    ],
    async () => {
      await Promise.all([
        db.items.clear(),
        db.collections.clear(),
        db.tags.clear(),
        db.profile.clear(),
        db.articleBodies.clear(),
        db.pdfBlobs.clear(),
        db.outbox.clear(),
        db.syncMeta.clear(),
      ]);
    },
  );
}

export async function getSyncMeta(
  db: OmniDatabase,
  key: SyncMetaRecord['key'],
): Promise<string | null> {
  const row = await db.syncMeta.get(key);
  return row?.value ?? null;
}

export async function setSyncMeta(
  db: OmniDatabase,
  key: SyncMetaRecord['key'],
  value: string | null,
): Promise<void> {
  if (value === null) {
    await db.syncMeta.delete(key);
  } else {
    await db.syncMeta.put({ key, value });
  }
}
