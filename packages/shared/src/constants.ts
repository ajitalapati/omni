export const ITEM_TYPES = ['URL', 'PDF'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_STATUSES = ['INBOX', 'READING', 'ARCHIVED'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const EXTRACTION_STATUSES = [
  'PENDING',
  'EXTRACTING',
  'UPLOADING',
  'READY',
  'FALLBACK',
  'FAILED',
] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const EXTRACTION_REASONS = [
  'PAYWALL_OR_BOT_BLOCK',
  'JS_REQUIRED',
  'FETCH_FAILED',
  'UNREADABLE',
] as const;
export type ExtractionReason = (typeof EXTRACTION_REASONS)[number];

export const SYNC_ENTITY_TYPES = [
  'ITEM',
  'COLLECTION',
  'TAG',
  'HIGHLIGHT',
  'PROFILE',
] as const;
export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number];

export const MANUAL_CONTENT_FORMATS = ['markdown', 'text', 'html'] as const;
export type ManualContentFormat = (typeof MANUAL_CONTENT_FORMATS)[number];

export const DDB_INDEX_NAMES = {
  GSI1: 'GSI1',
  GSI2: 'GSI2',
  GSI3: 'GSI3',
} as const;

export const OMNI_LIMITS = {
  MAX_PDF_SIZE_BYTES: 100 * 1024 * 1024,
  MAX_ARTICLE_FETCH_BYTES: 10 * 1024 * 1024,
  MAX_MANUAL_CONTENT_BYTES: 5 * 1024 * 1024,
  MAX_URL_LENGTH: 2048,
  MAX_TITLE_LENGTH: 500,
  MAX_COLLECTION_NAME_LENGTH: 120,
  MAX_TAG_LABEL_LENGTH: 64,
  MAX_TAGS_PER_ITEM: 50,
  MAX_SYNC_MUTATIONS_PER_BATCH: 100,
  DEFAULT_PAGE_LIMIT: 50,
  MAX_PAGE_LIMIT: 100,
  SOFT_DELETE_TTL_DAYS: 90,
  PRESIGNED_URL_EXPIRY_SECONDS: 900,
  AUTO_PROMOTE_READING_PERCENT: 5,
  WORDS_PER_MINUTE: 225,
} as const;

export const PDF_MAGIC_HEADER = '%PDF-';
export const PDF_CONTENT_TYPE = 'application/pdf';
export const ARTICLE_HTML_CONTENT_TYPE = 'text/html';
