import crypto from 'node:crypto';
import {
  type ExtractionReason,
  PDF_CONTENT_TYPE,
  parseXStatusUrl,
  s3ArticleHtmlKey,
  s3ArticleTextKey,
  s3OriginalPdfKey,
  urlIngestMessageSchema,
} from '@omni/shared';
import type {
  SQSBatchItemFailure,
  SQSBatchResponse,
  SQSEvent,
  SQSRecord,
} from 'aws-lambda';
import {
  type ArticleExtractSuccess,
  extractArticleFromHtml,
  isPdfMagicHeader,
} from '../extract/article.js';
import {
  FetchLimitError,
  type SafeFetchOptions,
  type SafeFetchResult,
  SsrfBlockedError,
  safeFetchUrl,
} from '../extract/ssrf.js';
import { extractXPost } from '../extract/x-post.js';
import {
  type ApiDependencies,
  getDefaultApiDependencies,
} from '../lib/clients.js';
import type { ContentStore } from '../lib/s3-storage.js';
import type { OmniRepo } from '../repo/omni-repo.js';

export interface UrlIngestDependencies {
  readonly repo: OmniRepo;
  readonly contentStore: ContentStore;
  readonly fetchUrl?: (
    url: string,
    options?: SafeFetchOptions,
  ) => Promise<SafeFetchResult>;
  readonly fetchOptions?: SafeFetchOptions;
  readonly now?: () => string;
}

function sha256BytesHex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function classifyHttpFailure(status: number): ExtractionReason {
  if (status === 401 || status === 402 || status === 403 || status === 429) {
    return 'PAYWALL_OR_BOT_BLOCK';
  }
  return 'FETCH_FAILED';
}

function derivePdfTitleFromUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const segment = decodeURIComponent(
      parsed.pathname.split('/').filter(Boolean).pop() ?? '',
    );
    const cleaned = segment
      .replace(/\.pdf$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    return cleaned || undefined;
  } catch {
    return undefined;
  }
}

async function storeExtractedArticle(
  deps: UrlIngestDependencies,
  userId: string,
  itemId: string,
  extracted: ArticleExtractSuccess,
  now: () => string,
): Promise<void> {
  const htmlKey = s3ArticleHtmlKey(userId, itemId);
  const textKey = s3ArticleTextKey(userId, itemId);

  await Promise.all([
    deps.contentStore.putObject(
      htmlKey,
      extracted.content.html,
      'text/html; charset=utf-8',
    ),
    deps.contentStore.putObject(
      textKey,
      extracted.content.text,
      'text/plain; charset=utf-8',
    ),
  ]);

  await deps.repo.updateItemExtraction(userId, itemId, {
    extractionStatus: 'READY',
    extractionReason: null,
    title: extracted.title,
    author: extracted.author,
    siteName: extracted.siteName,
    excerpt: extracted.excerpt,
    canonicalUrl: extracted.canonicalUrl,
    wordCount: extracted.content.wordCount,
    estimatedReadMinutes: extracted.content.estimatedReadMinutes,
    contentS3Key: htmlKey,
    textS3Key: textKey,
    contentHash: extracted.content.contentHash,
    now: now(),
  });
}

async function processRecord(
  deps: UrlIngestDependencies,
  record: SQSRecord,
): Promise<void> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(record.body);
  } catch {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'url_ingest_invalid_json',
        messageId: record.messageId,
      }),
    );
    return;
  }

  const parsed = urlIngestMessageSchema.safeParse(parsedJson);
  if (!parsed.success) {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'url_ingest_invalid_payload',
        messageId: record.messageId,
        issues: parsed.error.issues,
      }),
    );
    return;
  }

  const { userId, itemId, url } = parsed.data;
  const now = () => deps.now?.() ?? new Date().toISOString();

  const existing = await deps.repo.getItem(userId, itemId);
  if (!existing || existing.deletedAt) {
    console.info(
      JSON.stringify({
        level: 'info',
        event: 'url_ingest_item_missing_or_deleted',
        userId,
        itemId,
      }),
    );
    return;
  }

  await deps.repo.updateItemExtraction(userId, itemId, {
    extractionStatus: 'EXTRACTING',
    extractionReason: null,
    now: now(),
  });

  const fetcher = deps.fetchUrl ?? safeFetchUrl;

  const xStatus = parseXStatusUrl(url);
  if (xStatus) {
    const xResult = await extractXPost(xStatus, fetcher, deps.fetchOptions);
    if (xResult.ok) {
      // Keep the stored canonical URL so it still matches the dedup key.
      const article = { ...xResult.article, canonicalUrl: existing.canonicalUrl };
      await storeExtractedArticle(deps, userId, itemId, article, now);
      return;
    }
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'url_ingest_x_extract_failed',
        userId,
        itemId,
        error: xResult.error,
      }),
    );
  }

  let fetched: SafeFetchResult;
  try {
    fetched = await fetcher(url, deps.fetchOptions);
  } catch (err) {
    const reason: ExtractionReason = 'FETCH_FAILED';
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'url_ingest_fetch_failed',
        userId,
        itemId,
        blocked: err instanceof SsrfBlockedError || err instanceof FetchLimitError,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    await deps.repo.updateItemExtraction(userId, itemId, {
      extractionStatus: 'FALLBACK',
      extractionReason: reason,
      now: now(),
    });
    return;
  }

  if (fetched.status < 200 || fetched.status >= 300) {
    const reason = classifyHttpFailure(fetched.status);
    await deps.repo.updateItemExtraction(userId, itemId, {
      extractionStatus: 'FALLBACK',
      extractionReason: reason,
      now: now(),
    });
    return;
  }

  const normalizedContentType = fetched.contentType.toLowerCase();
  const isPdf =
    normalizedContentType.includes(PDF_CONTENT_TYPE) ||
    isPdfMagicHeader(fetched.body);

  if (isPdf) {
    const pdfKey = s3OriginalPdfKey(userId, itemId);
    const contentHash = sha256BytesHex(fetched.body);
    await deps.contentStore.putObject(pdfKey, fetched.body, PDF_CONTENT_TYPE);

    await deps.repo.updateItemExtraction(userId, itemId, {
      type: 'PDF',
      extractionStatus: 'READY',
      extractionReason: null,
      title: derivePdfTitleFromUrl(fetched.finalUrl) ?? existing.title,
      fileSizeBytes: fetched.body.byteLength,
      pdfS3Key: pdfKey,
      contentHash,
      now: now(),
    });
    return;
  }

  const rawHtml = new TextDecoder('utf-8', { fatal: false }).decode(
    fetched.body,
  );
  const extracted = await extractArticleFromHtml(rawHtml, fetched.finalUrl);

  if (!extracted.ok) {
    await deps.repo.updateItemExtraction(userId, itemId, {
      extractionStatus: 'FALLBACK',
      extractionReason: extracted.reason,
      title: extracted.title,
      siteName: extracted.siteName,
      excerpt: extracted.excerpt,
      canonicalUrl: extracted.canonicalUrl,
      now: now(),
    });
    return;
  }

  await storeExtractedArticle(deps, userId, itemId, extracted, now);
}

function getDefaultIngestDependencies(): UrlIngestDependencies {
  const apiDeps: ApiDependencies = getDefaultApiDependencies();
  return {
    repo: apiDeps.repo,
    contentStore: apiDeps.contentStore,
  };
}

export function createUrlIngestHandler(
  depsProvider: () => UrlIngestDependencies = getDefaultIngestDependencies,
) {
  return async function urlIngestHandler(
    event: SQSEvent,
  ): Promise<SQSBatchResponse> {
    const batchItemFailures: SQSBatchItemFailure[] = [];
    const deps = depsProvider();

    for (const record of event.Records) {
      try {
        await processRecord(deps, record);
      } catch (err) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'url_ingest_record_failed',
            messageId: record.messageId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures };
  };
}

export const handler = createUrlIngestHandler();
