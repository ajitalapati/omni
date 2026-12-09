import { z } from 'zod';
import {
  ARTICLE_HTML_CONTENT_TYPE,
  MANUAL_CONTENT_FORMATS,
  OMNI_LIMITS,
  PDF_CONTENT_TYPE,
} from '../constants.js';
import { tagSlugSchema } from '../tags.js';
import { ulidSchema } from '../ulid.js';
import {
  collectionSchema,
  highlightSchema,
  isoDateTimeSchema,
  itemSchema,
  itemStatusSchema,
  readingProgressSchema,
  tagSchema,
  userProfileSchema,
} from './domain.js';

// ---------------------------------------------------------------------------
// Common Error Envelope & Health
// ---------------------------------------------------------------------------

export const apiErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'UNPROCESSABLE_ENTITY',
  'NOT_IMPLEMENTED',
  'INTERNAL_ERROR',
]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorResponseSchema = z.object({
  error: z.object({
    code: apiErrorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const healthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.string(),
  stage: z.string(),
  timestamp: isoDateTimeSchema,
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

// ---------------------------------------------------------------------------
// Items (/api/v1/items)
// ---------------------------------------------------------------------------

export const listItemsQuerySchema = z.object({
  status: itemStatusSchema.optional(),
  collectionId: ulidSchema.optional(),
  tag: tagSlugSchema.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(OMNI_LIMITS.MAX_PAGE_LIMIT)
    .default(OMNI_LIMITS.DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).optional(),
});
export type ListItemsQuery = z.infer<typeof listItemsQuerySchema>;

export const listItemsResponseSchema = z.object({
  items: z.array(itemSchema),
  nextCursor: z.string().nullable(),
});
export type ListItemsResponse = z.infer<typeof listItemsResponseSchema>;

export const getItemResponseSchema = z.object({
  item: itemSchema,
});
export type GetItemResponse = z.infer<typeof getItemResponseSchema>;

export const createUrlItemRequestSchema = z.object({
  url: z
    .string()
    .trim()
    .url()
    .max(OMNI_LIMITS.MAX_URL_LENGTH)
    .refine(
      (value) => value.startsWith('http://') || value.startsWith('https://'),
      'URL must use http or https scheme',
    ),
  title: z.string().trim().min(1).max(OMNI_LIMITS.MAX_TITLE_LENGTH).optional(),
  collectionId: ulidSchema.nullable().optional(),
  tags: z
    .array(z.string().trim().min(1).max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH))
    .max(OMNI_LIMITS.MAX_TAGS_PER_ITEM)
    .optional(),
  itemId: ulidSchema.optional(),
});
export type CreateUrlItemRequest = z.infer<typeof createUrlItemRequestSchema>;

export const createUrlItemResponseSchema = z.object({
  item: itemSchema,
  deduplicated: z.boolean(),
});
export type CreateUrlItemResponse = z.infer<typeof createUrlItemResponseSchema>;

export const reextractItemResponseSchema = z.object({
  item: itemSchema,
  queued: z.boolean(),
});
export type ReextractItemResponse = z.infer<typeof reextractItemResponseSchema>;

export const putItemContentRequestSchema = z.object({
  content: z.string().min(1).max(OMNI_LIMITS.MAX_MANUAL_CONTENT_BYTES),
  format: z.enum(MANUAL_CONTENT_FORMATS).default('markdown'),
  title: z.string().trim().min(1).max(OMNI_LIMITS.MAX_TITLE_LENGTH).optional(),
});
export type PutItemContentRequest = z.infer<typeof putItemContentRequestSchema>;

export const putItemContentResponseSchema = z.object({
  item: itemSchema,
});
export type PutItemContentResponse = z.infer<
  typeof putItemContentResponseSchema
>;

export const initPdfUploadRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  title: z.string().trim().min(1).max(OMNI_LIMITS.MAX_TITLE_LENGTH).optional(),
  fileSizeBytes: z
    .number()
    .int()
    .min(1)
    .max(OMNI_LIMITS.MAX_PDF_SIZE_BYTES, 'PDF must be 100 MB or smaller'),
  contentType: z.literal(PDF_CONTENT_TYPE).default(PDF_CONTENT_TYPE),
  collectionId: ulidSchema.nullable().optional(),
  tags: z
    .array(z.string().trim().min(1).max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH))
    .max(OMNI_LIMITS.MAX_TAGS_PER_ITEM)
    .optional(),
  itemId: ulidSchema.optional(),
});
export type InitPdfUploadRequest = z.infer<typeof initPdfUploadRequestSchema>;

export const initPdfUploadResponseSchema = z.object({
  item: itemSchema,
  uploadUrl: z.string().url(),
  expiresAt: isoDateTimeSchema,
  requiredHeaders: z.record(z.string(), z.string()),
});
export type InitPdfUploadResponse = z.infer<typeof initPdfUploadResponseSchema>;

export const confirmPdfUploadRequestSchema = z.object({
  pageCount: z.number().int().min(1).optional(),
});
export type ConfirmPdfUploadRequest = z.infer<
  typeof confirmPdfUploadRequestSchema
>;

export const confirmPdfUploadResponseSchema = z.object({
  item: itemSchema,
});
export type ConfirmPdfUploadResponse = z.infer<
  typeof confirmPdfUploadResponseSchema
>;

export const getItemContentUrlResponseSchema = z.object({
  url: z.string().url(),
  contentType: z.enum([ARTICLE_HTML_CONTENT_TYPE, PDF_CONTENT_TYPE]),
  contentHash: z.string().nullable(),
  expiresAt: isoDateTimeSchema,
});
export type GetItemContentUrlResponse = z.infer<
  typeof getItemContentUrlResponseSchema
>;

export const updateItemRequestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(OMNI_LIMITS.MAX_TITLE_LENGTH)
      .optional(),
    status: itemStatusSchema.optional(),
    collectionId: ulidSchema.nullable().optional(),
    tags: z
      .array(z.string().trim().min(1).max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH))
      .max(OMNI_LIMITS.MAX_TAGS_PER_ITEM)
      .optional(),
  })
  .refine(
    (payload) =>
      payload.title !== undefined ||
      payload.status !== undefined ||
      payload.collectionId !== undefined ||
      payload.tags !== undefined,
    'At least one field must be provided',
  );
export type UpdateItemRequest = z.infer<typeof updateItemRequestSchema>;

export const updateItemResponseSchema = z.object({
  item: itemSchema,
});
export type UpdateItemResponse = z.infer<typeof updateItemResponseSchema>;

export const updateProgressRequestSchema = readingProgressSchema;
export type UpdateProgressRequest = z.infer<typeof updateProgressRequestSchema>;

export const updateProgressResponseSchema = z.object({
  item: itemSchema,
  applied: z.boolean(),
});
export type UpdateProgressResponse = z.infer<
  typeof updateProgressResponseSchema
>;

export const deleteItemResponseSchema = z.object({
  deleted: z.literal(true),
  itemId: ulidSchema,
  deletedAt: isoDateTimeSchema,
});
export type DeleteItemResponse = z.infer<typeof deleteItemResponseSchema>;

// ---------------------------------------------------------------------------
// Collections (/api/v1/collections)
// ---------------------------------------------------------------------------

export const listCollectionsResponseSchema = z.object({
  collections: z.array(collectionSchema),
});
export type ListCollectionsResponse = z.infer<
  typeof listCollectionsResponseSchema
>;

export const createCollectionRequestSchema = z.object({
  id: ulidSchema.optional(),
  name: z.string().trim().min(1).max(OMNI_LIMITS.MAX_COLLECTION_NAME_LENGTH),
  icon: z.string().trim().max(64).optional(),
  sortOrder: z.number().int().optional(),
});
export type CreateCollectionRequest = z.infer<
  typeof createCollectionRequestSchema
>;

export const createCollectionResponseSchema = z.object({
  collection: collectionSchema,
});
export type CreateCollectionResponse = z.infer<
  typeof createCollectionResponseSchema
>;

export const updateCollectionRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(OMNI_LIMITS.MAX_COLLECTION_NAME_LENGTH)
      .optional(),
    icon: z.string().trim().max(64).nullable().optional(),
    sortOrder: z.number().int().optional(),
  })
  .refine(
    (payload) =>
      payload.name !== undefined ||
      payload.icon !== undefined ||
      payload.sortOrder !== undefined,
    'At least one field must be provided',
  );
export type UpdateCollectionRequest = z.infer<
  typeof updateCollectionRequestSchema
>;

export const updateCollectionResponseSchema = z.object({
  collection: collectionSchema,
});
export type UpdateCollectionResponse = z.infer<
  typeof updateCollectionResponseSchema
>;

export const deleteCollectionResponseSchema = z.object({
  deleted: z.literal(true),
  collectionId: ulidSchema,
  deletedAt: isoDateTimeSchema,
});
export type DeleteCollectionResponse = z.infer<
  typeof deleteCollectionResponseSchema
>;

// ---------------------------------------------------------------------------
// Tags (/api/v1/tags)
// ---------------------------------------------------------------------------

export const listTagsResponseSchema = z.object({
  tags: z.array(tagSchema),
});
export type ListTagsResponse = z.infer<typeof listTagsResponseSchema>;

export const updateTagRequestSchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1)
      .max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH)
      .optional(),
    color: z.string().trim().max(32).nullable().optional(),
  })
  .refine(
    (payload) => payload.label !== undefined || payload.color !== undefined,
    'At least one field must be provided',
  );
export type UpdateTagRequest = z.infer<typeof updateTagRequestSchema>;

export const updateTagResponseSchema = z.object({
  tag: tagSchema,
});
export type UpdateTagResponse = z.infer<typeof updateTagResponseSchema>;

export const deleteTagResponseSchema = z.object({
  deleted: z.literal(true),
  slug: tagSlugSchema,
  deletedAt: isoDateTimeSchema,
});
export type DeleteTagResponse = z.infer<typeof deleteTagResponseSchema>;

// ---------------------------------------------------------------------------
// Delta Sync & Offline Mutations (/api/v1/sync)
// ---------------------------------------------------------------------------

export const syncQuerySchema = z.object({
  since: isoDateTimeSchema.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(OMNI_LIMITS.MAX_PAGE_LIMIT)
    .default(OMNI_LIMITS.DEFAULT_PAGE_LIMIT),
});
export type SyncQuery = z.infer<typeof syncQuerySchema>;

export const syncChangeRecordSchema = z.discriminatedUnion('entityType', [
  z.object({ entityType: z.literal('ITEM'), entity: itemSchema }),
  z.object({ entityType: z.literal('COLLECTION'), entity: collectionSchema }),
  z.object({ entityType: z.literal('TAG'), entity: tagSchema }),
  z.object({ entityType: z.literal('HIGHLIGHT'), entity: highlightSchema }),
  z.object({ entityType: z.literal('PROFILE'), entity: userProfileSchema }),
]);
export type SyncChangeRecord = z.infer<typeof syncChangeRecordSchema>;

export const syncResponseSchema = z.object({
  changes: z.array(syncChangeRecordSchema),
  nextCursor: z.string().nullable(),
  serverTime: isoDateTimeSchema,
});
export type SyncResponse = z.infer<typeof syncResponseSchema>;

export const offlineMutationSchema = z.discriminatedUnion('type', [
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('CREATE_URL'),
    payload: createUrlItemRequestSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('UPDATE_ITEM'),
    itemId: ulidSchema,
    payload: updateItemRequestSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('UPDATE_PROGRESS'),
    itemId: ulidSchema,
    payload: updateProgressRequestSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('DELETE_ITEM'),
    itemId: ulidSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('CREATE_COLLECTION'),
    payload: createCollectionRequestSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('UPDATE_COLLECTION'),
    collectionId: ulidSchema,
    payload: updateCollectionRequestSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('DELETE_COLLECTION'),
    collectionId: ulidSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('UPDATE_TAG'),
    slug: tagSlugSchema,
    payload: updateTagRequestSchema,
  }),
  z.object({
    mutationId: ulidSchema,
    createdAt: isoDateTimeSchema,
    type: z.literal('DELETE_TAG'),
    slug: tagSlugSchema,
  }),
]);
export type OfflineMutation = z.infer<typeof offlineMutationSchema>;

export const syncMutationsRequestSchema = z.object({
  mutations: z
    .array(offlineMutationSchema)
    .min(1)
    .max(OMNI_LIMITS.MAX_SYNC_MUTATIONS_PER_BATCH),
});
export type SyncMutationsRequest = z.infer<typeof syncMutationsRequestSchema>;

export const syncMutationResultSchema = z.object({
  mutationId: ulidSchema,
  status: z.enum(['APPLIED', 'SKIPPED', 'CONFLICT', 'ERROR']),
  entityId: z.string().optional(),
  error: z.string().optional(),
});
export type SyncMutationResult = z.infer<typeof syncMutationResultSchema>;

export const syncMutationsResponseSchema = z.object({
  results: z.array(syncMutationResultSchema),
  serverTime: isoDateTimeSchema,
});
export type SyncMutationsResponse = z.infer<typeof syncMutationsResponseSchema>;
