import { z } from 'zod';
import {
  EXTRACTION_REASONS,
  EXTRACTION_STATUSES,
  ITEM_STATUSES,
  ITEM_TYPES,
  OMNI_LIMITS,
} from '../constants.js';
import { tagSlugSchema } from '../tags.js';
import { ulidSchema } from '../ulid.js';

export const isoDateTimeSchema = z.string().datetime({ offset: true });

export const itemTypeSchema = z.enum(ITEM_TYPES);
export const itemStatusSchema = z.enum(ITEM_STATUSES);
export const extractionStatusSchema = z.enum(EXTRACTION_STATUSES);
export const extractionReasonSchema = z.enum(EXTRACTION_REASONS);

export const readingProgressSchema = z.object({
  percent: z.number().min(0).max(100),
  anchorIndex: z.number().int().min(0).optional(),
  scrollRatio: z.number().min(0).max(1).optional(),
  page: z.number().int().min(1).optional(),
  totalPages: z.number().int().min(1).optional(),
  pageScrollOffset: z.number().min(0).max(1).optional(),
  updatedAt: isoDateTimeSchema,
  deviceId: z.string().min(1).max(128),
});
export type ReadingProgress = z.infer<typeof readingProgressSchema>;

export const readerPrefsSchema = z.object({
  fontFamily: z.enum(['serif', 'sans', 'mono']).default('serif'),
  fontSizePx: z.number().int().min(12).max(32).default(18),
  lineHeight: z.number().min(1.2).max(2.4).default(1.65),
  contentWidth: z.enum(['narrow', 'medium', 'wide']).default('medium'),
  theme: z.enum(['light', 'sepia', 'dark', 'system']).default('system'),
  pdfInvertDarkMode: z.boolean().default(false),
  bionicReading: z.boolean().default(false),
});
export type ReaderPrefs = z.infer<typeof readerPrefsSchema>;

/** Applies a partial prefs patch on top of stored prefs (or schema defaults). */
export function mergeReaderPrefs(
  existing: ReaderPrefs | undefined,
  patch: Partial<ReaderPrefs>,
): ReaderPrefs {
  return readerPrefsSchema.parse({ ...(existing ?? {}), ...patch });
}

export const userProfileSchema = z.object({
  userId: z.string().min(1),
  email: z.string().email(),
  readerPrefs: readerPrefsSchema.optional(),
  storageBytesUsed: z.number().int().min(0).default(0),
  updatedAt: isoDateTimeSchema,
});
export type UserProfile = z.infer<typeof userProfileSchema>;

export const itemSchema = z.object({
  id: ulidSchema,
  userId: z.string().min(1),
  type: itemTypeSchema,
  status: itemStatusSchema,
  extractionStatus: extractionStatusSchema,
  extractionReason: extractionReasonSchema.optional(),
  title: z.string().min(1).max(OMNI_LIMITS.MAX_TITLE_LENGTH),
  sourceUrl: z.string().url().max(OMNI_LIMITS.MAX_URL_LENGTH).optional(),
  canonicalUrl: z.string().url().max(OMNI_LIMITS.MAX_URL_LENGTH).optional(),
  author: z.string().max(256).optional(),
  siteName: z.string().max(256).optional(),
  excerpt: z.string().max(1000).optional(),
  wordCount: z.number().int().min(0).optional(),
  estimatedReadMinutes: z.number().int().min(0).optional(),
  fileSizeBytes: z.number().int().min(0).optional(),
  pageCount: z.number().int().min(1).optional(),
  contentS3Key: z.string().min(1).optional(),
  textS3Key: z.string().min(1).optional(),
  pdfS3Key: z.string().min(1).optional(),
  contentHash: z.string().min(1).optional(),
  collectionId: ulidSchema.nullable().optional(),
  tags: z.array(tagSlugSchema).max(OMNI_LIMITS.MAX_TAGS_PER_ITEM).default([]),
  progress: readingProgressSchema.optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.optional(),
  ttl: z.number().int().positive().optional(),
});
export type Item = z.infer<typeof itemSchema>;

export const collectionSchema = z.object({
  id: ulidSchema,
  userId: z.string().min(1),
  name: z.string().min(1).max(OMNI_LIMITS.MAX_COLLECTION_NAME_LENGTH),
  icon: z.string().max(64).optional(),
  sortOrder: z.number().int().default(0),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.optional(),
  ttl: z.number().int().positive().optional(),
});
export type Collection = z.infer<typeof collectionSchema>;

export const tagSchema = z.object({
  slug: tagSlugSchema,
  userId: z.string().min(1),
  label: z.string().min(1).max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH),
  color: z.string().max(32).optional(),
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.optional(),
  ttl: z.number().int().positive().optional(),
});
export type Tag = z.infer<typeof tagSchema>;

export const articleHighlightLocatorSchema = z.object({
  kind: z.literal('ARTICLE'),
  blockIndex: z.number().int().min(0),
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(0),
});

export const pdfHighlightRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
});

export const pdfHighlightLocatorSchema = z.object({
  kind: z.literal('PDF'),
  page: z.number().int().min(1),
  rects: z.array(pdfHighlightRectSchema).min(1),
});

export const highlightLocatorSchema = z.discriminatedUnion('kind', [
  articleHighlightLocatorSchema,
  pdfHighlightLocatorSchema,
]);
export type HighlightLocator = z.infer<typeof highlightLocatorSchema>;

export const highlightSchema = z.object({
  id: ulidSchema,
  userId: z.string().min(1),
  itemId: ulidSchema,
  quote: z.string().min(1).max(4000),
  note: z.string().max(4000).optional(),
  color: z.string().min(1).max(32),
  locator: highlightLocatorSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.optional(),
  ttl: z.number().int().positive().optional(),
});
export type Highlight = z.infer<typeof highlightSchema>;

export const runtimeConfigSchema = z.object({
  region: z.string().min(1),
  userPoolId: z.string().min(1),
  userPoolClientId: z.string().min(1),
  apiBaseUrl: z.string().min(1).default('/api/v1'),
});
export type RuntimeConfig = z.infer<typeof runtimeConfigSchema>;
