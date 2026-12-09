import {
  type ItemStatus,
  OMNI_LIMITS,
  type SyncEntityType,
} from '../constants.js';

export interface PrimaryKey {
  PK: string;
  SK: string;
}

export interface Gsi1Key {
  GSI1PK: string;
  GSI1SK: string;
}

export interface Gsi2Key {
  GSI2PK: string;
  GSI2SK: string;
}

export interface Gsi3Key {
  GSI3PK: string;
  GSI3SK: string;
}

export const KEY_PREFIXES = {
  USER: 'USER#',
  PROFILE: 'PROFILE',
  ITEM: 'ITEM#',
  URL: 'URL#',
  COL: 'COL#',
  TAG: 'TAG#',
  HL: 'HL#',
  STATUS: 'STATUS#',
  HIGHLIGHTS: 'HIGHLIGHTS',
  SYNC: 'SYNC',
} as const;

function assertNonEmpty(value: string, label: string): void {
  if (!value || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
}

export function userPk(userId: string): string {
  assertNonEmpty(userId, 'userId');
  return `${KEY_PREFIXES.USER}${userId}`;
}

export function profileKey(userId: string): PrimaryKey {
  return {
    PK: userPk(userId),
    SK: KEY_PREFIXES.PROFILE,
  };
}

export function itemSk(itemId: string): string {
  assertNonEmpty(itemId, 'itemId');
  return `${KEY_PREFIXES.ITEM}${itemId}`;
}

export function itemKey(userId: string, itemId: string): PrimaryKey {
  return {
    PK: userPk(userId),
    SK: itemSk(itemId),
  };
}

export function urlDedupSk(canonicalUrlHash: string): string {
  assertNonEmpty(canonicalUrlHash, 'canonicalUrlHash');
  return `${KEY_PREFIXES.URL}${canonicalUrlHash}`;
}

export function urlDedupKey(
  userId: string,
  canonicalUrlHash: string,
): PrimaryKey {
  return {
    PK: userPk(userId),
    SK: urlDedupSk(canonicalUrlHash),
  };
}

export function collectionSk(collectionId: string): string {
  assertNonEmpty(collectionId, 'collectionId');
  return `${KEY_PREFIXES.COL}${collectionId}`;
}

export function collectionKey(
  userId: string,
  collectionId: string,
): PrimaryKey {
  return {
    PK: userPk(userId),
    SK: collectionSk(collectionId),
  };
}

export function tagCatalogSk(tagSlug: string): string {
  assertNonEmpty(tagSlug, 'tagSlug');
  return `${KEY_PREFIXES.TAG}${tagSlug}`;
}

export function tagCatalogKey(userId: string, tagSlug: string): PrimaryKey {
  return {
    PK: userPk(userId),
    SK: tagCatalogSk(tagSlug),
  };
}

export function tagItemLinkPk(userId: string, tagSlug: string): string {
  assertNonEmpty(tagSlug, 'tagSlug');
  return `${userPk(userId)}#${KEY_PREFIXES.TAG}${tagSlug}`;
}

export function tagItemLinkSk(createdAt: string, itemId: string): string {
  assertNonEmpty(createdAt, 'createdAt');
  assertNonEmpty(itemId, 'itemId');
  return `${createdAt}#${KEY_PREFIXES.ITEM}${itemId}`;
}

export function tagItemLinkKey(
  userId: string,
  tagSlug: string,
  createdAt: string,
  itemId: string,
): PrimaryKey {
  return {
    PK: tagItemLinkPk(userId, tagSlug),
    SK: tagItemLinkSk(createdAt, itemId),
  };
}

export function highlightPk(userId: string, itemId: string): string {
  assertNonEmpty(itemId, 'itemId');
  return `${userPk(userId)}#${KEY_PREFIXES.ITEM}${itemId}`;
}

export function highlightSk(highlightId: string): string {
  assertNonEmpty(highlightId, 'highlightId');
  return `${KEY_PREFIXES.HL}${highlightId}`;
}

export function highlightKey(
  userId: string,
  itemId: string,
  highlightId: string,
): PrimaryKey {
  return {
    PK: highlightPk(userId, itemId),
    SK: highlightSk(highlightId),
  };
}

export function gsi1ItemStatusPk(userId: string, status: ItemStatus): string {
  return `${userPk(userId)}#${KEY_PREFIXES.STATUS}${status}`;
}

export function gsi1ItemStatusKey(
  userId: string,
  status: ItemStatus,
  createdAt: string,
  itemId: string,
): Gsi1Key {
  assertNonEmpty(createdAt, 'createdAt');
  assertNonEmpty(itemId, 'itemId');
  return {
    GSI1PK: gsi1ItemStatusPk(userId, status),
    GSI1SK: `${createdAt}#${itemId}`,
  };
}

export function gsi1HighlightsPk(userId: string): string {
  return `${userPk(userId)}#${KEY_PREFIXES.HIGHLIGHTS}`;
}

export function gsi1HighlightKey(
  userId: string,
  createdAt: string,
  highlightId: string,
): Gsi1Key {
  assertNonEmpty(createdAt, 'createdAt');
  assertNonEmpty(highlightId, 'highlightId');
  return {
    GSI1PK: gsi1HighlightsPk(userId),
    GSI1SK: `${createdAt}#${highlightId}`,
  };
}

export function gsi2SyncPk(userId: string): string {
  return `${userPk(userId)}#${KEY_PREFIXES.SYNC}`;
}

export function gsi2SyncKey(
  userId: string,
  updatedAt: string,
  entityType: SyncEntityType,
  id: string,
): Gsi2Key {
  assertNonEmpty(updatedAt, 'updatedAt');
  assertNonEmpty(id, 'id');
  return {
    GSI2PK: gsi2SyncPk(userId),
    GSI2SK: `${updatedAt}#${entityType}#${id}`,
  };
}

/**
 * Returns the GSI2SK lower bound for `GSI2SK > :since` delta sync queries.
 * Passing the raw ISO-8601 timestamp ensures any records written at the exact
 * same millisecond (`<since>#<entityType>#<id>`) are still captured cleanly.
 */
export function gsi2SyncSinceLowerBound(sinceIso: string): string {
  assertNonEmpty(sinceIso, 'sinceIso');
  return sinceIso;
}

export function gsi3CollectionPk(userId: string, collectionId: string): string {
  assertNonEmpty(collectionId, 'collectionId');
  return `${userPk(userId)}#${KEY_PREFIXES.COL}${collectionId}`;
}

export function gsi3CollectionKey(
  userId: string,
  collectionId: string,
  createdAt: string,
  itemId: string,
): Gsi3Key {
  assertNonEmpty(createdAt, 'createdAt');
  assertNonEmpty(itemId, 'itemId');
  return {
    GSI3PK: gsi3CollectionPk(userId, collectionId),
    GSI3SK: `${createdAt}#${itemId}`,
  };
}

/**
 * Computes DynamoDB TTL (Unix epoch seconds) for soft-deleted tombstones.
 */
export function computeSoftDeleteTtl(
  deletedAtIso: string,
  retentionDays: number = OMNI_LIMITS.SOFT_DELETE_TTL_DAYS,
): number {
  const deletedMs = Date.parse(deletedAtIso);
  if (Number.isNaN(deletedMs)) {
    throw new Error(`Invalid ISO timestamp: ${deletedAtIso}`);
  }
  return Math.floor(deletedMs / 1000) + retentionDays * 86400;
}
