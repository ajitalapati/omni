import {
  ARTICLE_HTML_CONTENT_TYPE,
  type ConfirmPdfUploadResponse,
  type CreateUrlItemResponse,
  type DeleteItemResponse,
  type GetItemContentUrlResponse,
  type GetItemResponse,
  type InitPdfUploadResponse,
  type ListItemsResponse,
  OMNI_LIMITS,
  PDF_CONTENT_TYPE,
  type PutItemContentResponse,
  type ReextractItemResponse,
  type UpdateItemResponse,
  type UpdateProgressResponse,
  confirmPdfUploadRequestSchema,
  createUrlItemRequestSchema,
  hashCanonicalUrl,
  initPdfUploadRequestSchema,
  isValidUlid,
  listItemsQuerySchema,
  newId,
  putItemContentRequestSchema,
  s3ArticleHtmlKey,
  s3ArticleTextKey,
  s3OriginalPdfKey,
  updateItemRequestSchema,
  updateProgressRequestSchema,
} from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { isPdfMagicHeader } from '../extract/article.js';
import { processManualContent } from '../extract/sanitize.js';
import type { ApiDependencies } from '../lib/clients.js';
import {
  HttpError,
  jsonResponse,
  parseJsonBody,
  parseOptionalJsonBody,
} from '../lib/http.js';

function assertItemId(itemId: string): string {
  if (!isValidUlid(itemId)) {
    throw new HttpError(400, 'BAD_REQUEST', `Invalid itemId: ${itemId}`);
  }
  return itemId;
}

function deriveUrlFallbackTitle(rawUrl: string): {
  title: string;
  siteName?: string;
} {
  try {
    const parsed = new URL(rawUrl);
    const hostname = parsed.hostname.replace(/^www\./, '');
    const pathSegment = parsed.pathname
      .split('/')
      .filter(Boolean)
      .pop()
      ?.replace(/[-_]+/g, ' ')
      .trim();
    const title = pathSegment ? `${hostname} — ${pathSegment}` : hostname;
    return {
      title: title.slice(0, OMNI_LIMITS.MAX_TITLE_LENGTH),
      siteName: hostname,
    };
  } catch {
    return { title: rawUrl.slice(0, OMNI_LIMITS.MAX_TITLE_LENGTH) };
  }
}

function derivePdfTitle(fileName: string): string {
  const cleaned = fileName
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return (cleaned || fileName).slice(0, OMNI_LIMITS.MAX_TITLE_LENGTH);
}

export async function handleListItems(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const parsed = listItemsQuerySchema.safeParse(
    event.queryStringParameters ?? {},
  );
  if (!parsed.success) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      'Invalid query parameters',
      parsed.error.flatten(),
    );
  }

  const result = await deps.repo.listItems(userId, parsed.data);
  const body: ListItemsResponse = {
    items: result.items,
    nextCursor: result.nextCursor,
  };
  return jsonResponse(200, body);
}

export async function handleGetItem(
  deps: ApiDependencies,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const item = await deps.repo.getItem(userId, itemId);
  if (!item || item.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
  }
  const body: GetItemResponse = { item };
  return jsonResponse(200, body);
}

export async function handleCreateUrlItem(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const input = parseJsonBody(event, createUrlItemRequestSchema);
  const now = deps.now?.() ?? new Date().toISOString();

  let canonicalUrl: string;
  let urlHash: string;
  try {
    ({ canonicalUrl, urlHash } = await hashCanonicalUrl(input.url));
  } catch (err) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      err instanceof Error ? err.message : 'Invalid URL',
    );
  }

  const fallback = deriveUrlFallbackTitle(canonicalUrl);
  const { item, deduplicated } = await deps.repo.createUrlItem(userId, {
    itemId: input.itemId,
    sourceUrl: input.url,
    canonicalUrl,
    urlHash,
    title: input.title ?? fallback.title,
    siteName: fallback.siteName,
    collectionId: input.collectionId,
    tags: input.tags,
    now,
  });

  if (!deduplicated) {
    await deps.queue.enqueueUrlIngest({
      userId,
      itemId: item.id,
      url: canonicalUrl,
      requestedAt: now,
      reason: 'INITIAL',
    });
  }

  const body: CreateUrlItemResponse = { item, deduplicated };
  return jsonResponse(deduplicated ? 200 : 202, body);
}

export async function handleInitPdfUpload(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const input = parseJsonBody(event, initPdfUploadRequestSchema);
  const now = deps.now?.() ?? new Date().toISOString();
  const itemId = input.itemId ?? newId();
  const pdfS3Key = s3OriginalPdfKey(userId, itemId);

  const item = await deps.repo.createPdfItem(userId, {
    itemId,
    title: input.title ?? derivePdfTitle(input.fileName),
    fileSizeBytes: input.fileSizeBytes,
    pdfS3Key,
    collectionId: input.collectionId,
    tags: input.tags,
    now,
  });

  const presigned = await deps.contentStore.createPdfUploadUrl(
    pdfS3Key,
    input.fileSizeBytes,
  );

  const body: InitPdfUploadResponse = {
    item,
    uploadUrl: presigned.uploadUrl,
    expiresAt: presigned.expiresAt,
    requiredHeaders: presigned.requiredHeaders,
  };
  return jsonResponse(201, body);
}

export async function handleConfirmPdfUpload(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const input = parseOptionalJsonBody(event, confirmPdfUploadRequestSchema);
  const item = await deps.repo.getItem(userId, itemId);
  if (!item || item.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
  }
  if (item.type !== 'PDF') {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      'Only PDF items support upload confirmation',
    );
  }

  const pdfKey = item.pdfS3Key ?? s3OriginalPdfKey(userId, itemId);
  const head = await deps.contentStore.headObject(pdfKey);
  if (!head) {
    throw new HttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Uploaded PDF object not found in storage',
    );
  }
  if (head.contentLength > OMNI_LIMITS.MAX_PDF_SIZE_BYTES) {
    await deps.contentStore.deleteItemObjects(userId, itemId);
    throw new HttpError(
      413,
      'PAYLOAD_TOO_LARGE',
      'Uploaded PDF exceeds maximum allowed size of 100 MB',
    );
  }
  if (head.contentLength < 5) {
    await deps.contentStore.deleteItemObjects(userId, itemId);
    throw new HttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Uploaded file is too small to be a valid PDF',
    );
  }

  const magicBytes = await deps.contentStore.getObjectRange(pdfKey, 0, 4);
  if (!magicBytes || !isPdfMagicHeader(magicBytes)) {
    await deps.contentStore.deleteItemObjects(userId, itemId);
    throw new HttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Uploaded file does not start with valid %PDF- header',
    );
  }

  const now = deps.now?.() ?? new Date().toISOString();
  const updated = await deps.repo.updateItemExtraction(userId, itemId, {
    extractionStatus: 'READY',
    extractionReason: null,
    fileSizeBytes: head.contentLength,
    pageCount: input.pageCount,
    pdfS3Key: pdfKey,
    contentHash: head.eTag?.replaceAll('"', ''),
    now,
  });

  const body: ConfirmPdfUploadResponse = { item: updated };
  return jsonResponse(200, body);
}

export async function handleGetItemContentUrl(
  deps: ApiDependencies,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const item = await deps.repo.getItem(userId, itemId);
  if (!item || item.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
  }

  const isPdf = item.type === 'PDF';
  const s3Key = isPdf ? item.pdfS3Key : item.contentS3Key;
  if (!s3Key) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `Content is not available yet for item ${itemId}`,
    );
  }

  const presigned = await deps.contentStore.createGetUrl(s3Key);
  const body: GetItemContentUrlResponse = {
    url: presigned.url,
    contentType: isPdf ? PDF_CONTENT_TYPE : ARTICLE_HTML_CONTENT_TYPE,
    contentHash: item.contentHash ?? null,
    expiresAt: presigned.expiresAt,
  };
  return jsonResponse(200, body);
}

export async function handleGetItemContent(
  deps: ApiDependencies,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const item = await deps.repo.getItem(userId, itemId);
  if (!item || item.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
  }

  if (item.type === 'PDF') {
    if (!item.pdfS3Key) {
      throw new HttpError(
        404,
        'NOT_FOUND',
        `PDF content not available for item ${itemId}`,
      );
    }
    const presigned = await deps.contentStore.createGetUrl(item.pdfS3Key);
    return jsonResponse(200, {
      itemId: item.id,
      type: 'PDF',
      contentType: PDF_CONTENT_TYPE,
      url: presigned.url,
      contentHash: item.contentHash ?? null,
      expiresAt: presigned.expiresAt,
    });
  }

  if (!item.contentS3Key) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `Article content not available for item ${itemId}`,
    );
  }

  const [html, text, presigned] = await Promise.all([
    deps.contentStore.getObjectText(item.contentS3Key),
    item.textS3Key
      ? deps.contentStore.getObjectText(item.textS3Key)
      : Promise.resolve(null),
    deps.contentStore.createGetUrl(item.contentS3Key),
  ]);

  if (html === null) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `Article HTML object missing for item ${itemId}`,
    );
  }

  return jsonResponse(200, {
    itemId: item.id,
    type: 'URL',
    contentType: ARTICLE_HTML_CONTENT_TYPE,
    html,
    text,
    url: presigned.url,
    contentHash: item.contentHash ?? null,
    expiresAt: presigned.expiresAt,
  });
}

export async function handlePutItemContent(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const input = parseJsonBody(event, putItemContentRequestSchema);
  const existing = await deps.repo.getItem(userId, itemId);
  if (!existing || existing.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
  }

  const processed = await processManualContent(input.content, input.format);
  if (!processed.html || processed.wordCount === 0) {
    throw new HttpError(
      422,
      'UNPROCESSABLE_ENTITY',
      'Sanitized content is empty',
    );
  }

  const htmlKey = s3ArticleHtmlKey(userId, itemId);
  const textKey = s3ArticleTextKey(userId, itemId);

  await Promise.all([
    deps.contentStore.putObject(
      htmlKey,
      processed.html,
      'text/html; charset=utf-8',
    ),
    deps.contentStore.putObject(
      textKey,
      processed.text,
      'text/plain; charset=utf-8',
    ),
  ]);

  const now = deps.now?.() ?? new Date().toISOString();
  const excerpt = processed.text.slice(0, 280);
  const updated = await deps.repo.updateItemExtraction(userId, itemId, {
    extractionStatus: 'READY',
    extractionReason: null,
    title: input.title,
    excerpt,
    wordCount: processed.wordCount,
    estimatedReadMinutes: processed.estimatedReadMinutes,
    contentS3Key: htmlKey,
    textS3Key: textKey,
    contentHash: processed.contentHash,
    now,
  });

  const body: PutItemContentResponse = { item: updated };
  return jsonResponse(200, body);
}

export async function handleReextractItem(
  deps: ApiDependencies,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const existing = await deps.repo.getItem(userId, itemId);
  if (!existing || existing.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', `Item ${itemId} not found`);
  }
  const targetUrl = existing.canonicalUrl ?? existing.sourceUrl;
  if (!targetUrl) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      'Item does not have a source URL to re-extract',
    );
  }

  const now = deps.now?.() ?? new Date().toISOString();
  const updated = await deps.repo.updateItemExtraction(userId, itemId, {
    extractionStatus: 'PENDING',
    extractionReason: null,
    now,
  });

  await deps.queue.enqueueUrlIngest({
    userId,
    itemId,
    url: targetUrl,
    requestedAt: now,
    reason: 'REEXTRACT',
  });

  const body: ReextractItemResponse = { item: updated, queued: true };
  return jsonResponse(202, body);
}

export async function handleUpdateItem(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const input = parseJsonBody(event, updateItemRequestSchema);
  const now = deps.now?.() ?? new Date().toISOString();
  const item = await deps.repo.updateItem(userId, itemId, { ...input, now });
  const body: UpdateItemResponse = { item };
  return jsonResponse(200, body);
}

export async function handleUpdateProgress(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const progress = parseJsonBody(event, updateProgressRequestSchema);
  const now = deps.now?.() ?? new Date().toISOString();
  const result = await deps.repo.updateProgress(userId, itemId, progress, now);
  const body: UpdateProgressResponse = {
    item: result.item,
    applied: result.applied,
  };
  return jsonResponse(200, body);
}

export async function handleDeleteItem(
  deps: ApiDependencies,
  userId: string,
  itemId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertItemId(itemId);
  const now = deps.now?.() ?? new Date().toISOString();
  const { deletedAt } = await deps.repo.softDeleteItem(userId, itemId, now);
  await deps.contentStore.deleteItemObjects(userId, itemId);

  const body: DeleteItemResponse = {
    deleted: true,
    itemId,
    deletedAt,
  };
  return jsonResponse(200, body);
}
