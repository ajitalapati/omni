import {
  OMNI_LIMITS,
  type OfflineMutation,
  type SyncMutationResult,
  type SyncMutationsResponse,
  type SyncResponse,
  hashCanonicalUrl,
  hostnameWithoutWww,
  syncMutationsRequestSchema,
  syncQuerySchema,
} from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import type { ApiDependencies } from '../lib/clients.js';
import { createUrlItemAndEnqueue } from '../lib/create-url-item.js';
import { HttpError, jsonResponse, parseJsonBody, parseQuery } from '../lib/http.js';
import { nowIso } from '../lib/time.js';

export async function handleSyncDelta(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const query = parseQuery(
    event,
    syncQuerySchema,
    'Invalid sync query parameters',
  );

  const serverTime = nowIso(deps);
  const result = await deps.repo.querySyncChanges(userId, query);

  const body: SyncResponse = {
    changes: result.changes,
    nextCursor: result.nextCursor,
    serverTime,
  };
  return jsonResponse(200, body);
}

async function applyOfflineMutation(
  deps: ApiDependencies,
  userId: string,
  mutation: OfflineMutation,
  now: string,
): Promise<SyncMutationResult> {
  const claimed = await deps.repo.claimMutationReceipt(
    userId,
    mutation.mutationId,
    now,
  );
  if (!claimed) {
    return {
      mutationId: mutation.mutationId,
      status: 'SKIPPED',
    };
  }

  try {
    switch (mutation.type) {
      case 'CREATE_URL': {
        const { canonicalUrl, urlHash } = await hashCanonicalUrl(
          mutation.payload.url,
        );
        const hostname = hostnameWithoutWww(canonicalUrl) ?? canonicalUrl;
        const { item } = await createUrlItemAndEnqueue(deps, userId, {
          itemId: mutation.payload.itemId,
          sourceUrl: mutation.payload.url,
          canonicalUrl,
          urlHash,
          title: (mutation.payload.title ?? hostname).slice(
            0,
            OMNI_LIMITS.MAX_TITLE_LENGTH,
          ),
          siteName: hostname,
          collectionId: mutation.payload.collectionId,
          tags: mutation.payload.tags,
          now,
        });
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: item.id,
        };
      }

      case 'UPDATE_ITEM': {
        const item = await deps.repo.updateItem(userId, mutation.itemId, {
          ...mutation.payload,
          now,
        });
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: item.id,
        };
      }

      case 'UPDATE_PROGRESS': {
        const res = await deps.repo.updateProgress(
          userId,
          mutation.itemId,
          mutation.payload,
          now,
        );
        return {
          mutationId: mutation.mutationId,
          status: res.applied ? 'APPLIED' : 'CONFLICT',
          entityId: res.item.id,
        };
      }

      case 'DELETE_ITEM': {
        const res = await deps.repo.softDeleteItem(
          userId,
          mutation.itemId,
          now,
        );
        await deps.contentStore.deleteItemObjects(userId, mutation.itemId);
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: res.item.id,
        };
      }

      case 'CREATE_COLLECTION': {
        const col = await deps.repo.createCollection(
          userId,
          mutation.payload,
          now,
        );
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: col.id,
        };
      }

      case 'UPDATE_COLLECTION': {
        const col = await deps.repo.updateCollection(
          userId,
          mutation.collectionId,
          mutation.payload,
          now,
        );
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: col.id,
        };
      }

      case 'DELETE_COLLECTION': {
        const res = await deps.repo.softDeleteCollection(
          userId,
          mutation.collectionId,
          now,
        );
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: res.collectionId,
        };
      }

      case 'UPDATE_TAG': {
        const tag = await deps.repo.updateTag(
          userId,
          mutation.slug,
          mutation.payload,
          now,
        );
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: tag.slug,
        };
      }

      case 'DELETE_TAG': {
        const res = await deps.repo.softDeleteTag(userId, mutation.slug, now);
        return {
          mutationId: mutation.mutationId,
          status: 'APPLIED',
          entityId: res.slug,
        };
      }
    }
  } catch (err) {
    if (err instanceof HttpError && err.statusCode === 404) {
      return {
        mutationId: mutation.mutationId,
        status: 'SKIPPED',
        error: err.message,
      };
    }
    return {
      mutationId: mutation.mutationId,
      status: 'ERROR',
      error: err instanceof Error ? err.message : 'Mutation failed',
    };
  }
}

export async function handleSyncMutations(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const input = parseJsonBody(event, syncMutationsRequestSchema);
  const serverTime = nowIso(deps);

  const results: SyncMutationResult[] = [];
  for (const mutation of input.mutations) {
    const result = await applyOfflineMutation(
      deps,
      userId,
      mutation,
      serverTime,
    );
    results.push(result);
  }

  const body: SyncMutationsResponse = {
    results,
    serverTime,
  };
  return jsonResponse(200, body);
}
