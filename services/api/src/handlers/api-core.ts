import type { HealthResponse } from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import {
  getAuthenticatedUserEmail,
  getAuthenticatedUserId,
} from '../lib/auth.js';
import {
  type ApiDependencies,
  getDefaultApiDependencies,
} from '../lib/clients.js';
import { getStage } from '../lib/env.js';
import { HttpError, errorResponse, jsonResponse } from '../lib/http.js';
import {
  handleCreateCollection,
  handleDeleteCollection,
  handleListCollections,
  handleUpdateCollection,
} from '../routes/collections.js';
import {
  handleConfirmPdfUpload,
  handleCreateUrlItem,
  handleDeleteItem,
  handleGetItem,
  handleGetItemContent,
  handleGetItemContentUrl,
  handleInitPdfUpload,
  handleListItems,
  handlePutItemContent,
  handleReextractItem,
  handleUpdateItem,
  handleUpdateProgress,
} from '../routes/items.js';
import { handleGetProfile, handlePatchProfile } from '../routes/profile.js';
import { handleSyncDelta, handleSyncMutations } from '../routes/sync.js';
import {
  handleCreateTag,
  handleDeleteTag,
  handleListTags,
  handleUpdateTag,
} from '../routes/tags.js';

function normalizePath(rawPath: string): string {
  if (rawPath.length > 1 && rawPath.endsWith('/')) {
    return rawPath.slice(0, -1);
  }
  return rawPath;
}

export function createApiCoreHandler(
  depsProvider: () => ApiDependencies = getDefaultApiDependencies,
) {
  return async function apiCoreHandler(
    event: APIGatewayProxyEventV2,
  ): Promise<APIGatewayProxyStructuredResultV2> {
    const method = event.requestContext.http.method.toUpperCase();
    const path = normalizePath(event.rawPath);

    if (method === 'GET' && path === '/api/v1/health') {
      const body: HealthResponse = {
        ok: true,
        service: 'omni-api',
        stage: getStage(),
        timestamp: new Date().toISOString(),
      };
      return jsonResponse(200, body);
    }

    const userId = getAuthenticatedUserId(event);
    if (!userId) {
      return errorResponse(401, 'UNAUTHORIZED', 'Valid Cognito JWT required');
    }

    const email = getAuthenticatedUserEmail(event) ?? `${userId}@omni.local`;

    try {
      const deps = depsProvider();

      if (path === '/api/v1/profile') {
        if (method === 'GET') return await handleGetProfile(deps, userId, email);
        if (method === 'PATCH') {
          return await handlePatchProfile(deps, event, userId, email);
        }
      }

      if (path === '/api/v1/items') {
        if (method === 'GET') return await handleListItems(deps, event, userId);
      }

      if (path === '/api/v1/items/url' && method === 'POST') {
        return await handleCreateUrlItem(deps, event, userId);
      }

      if (
        (path === '/api/v1/items/pdf/init' ||
          path === '/api/v1/items/pdf/upload-url') &&
        method === 'POST'
      ) {
        return await handleInitPdfUpload(deps, event, userId);
      }

      const itemSubMatch = /^\/api\/v1\/items\/([^/]+)\/([^/]+)$/.exec(path);
      if (itemSubMatch) {
        const itemId = itemSubMatch[1] ?? '';
        const action = itemSubMatch[2] ?? '';

        if (action === 'confirm-upload' && method === 'POST') {
          return await handleConfirmPdfUpload(deps, event, userId, itemId);
        }
        if (action === 'content-url' && method === 'GET') {
          return await handleGetItemContentUrl(deps, userId, itemId);
        }
        if (action === 'content' && method === 'GET') {
          return await handleGetItemContent(deps, userId, itemId);
        }
        if (action === 'content' && method === 'PUT') {
          return await handlePutItemContent(deps, event, userId, itemId);
        }
        if (
          (action === 'reextract' || action === 're-extract') &&
          method === 'POST'
        ) {
          return await handleReextractItem(deps, userId, itemId);
        }
        if (
          action === 'progress' &&
          (method === 'PATCH' || method === 'PUT')
        ) {
          return await handleUpdateProgress(deps, event, userId, itemId);
        }
      }

      const itemMatch = /^\/api\/v1\/items\/([^/]+)$/.exec(path);
      if (itemMatch) {
        const itemId = itemMatch[1] ?? '';
        if (method === 'GET') return await handleGetItem(deps, userId, itemId);
        if (method === 'PATCH') {
          return await handleUpdateItem(deps, event, userId, itemId);
        }
        if (method === 'DELETE') {
          return await handleDeleteItem(deps, userId, itemId);
        }
      }

      if (path === '/api/v1/collections') {
        if (method === 'GET') return await handleListCollections(deps, userId);
        if (method === 'POST') {
          return await handleCreateCollection(deps, event, userId);
        }
      }

      const colMatch = /^\/api\/v1\/collections\/([^/]+)$/.exec(path);
      if (colMatch) {
        const collectionId = colMatch[1] ?? '';
        if (method === 'PATCH') {
          return await handleUpdateCollection(deps, event, userId, collectionId);
        }
        if (method === 'DELETE') {
          return await handleDeleteCollection(deps, userId, collectionId);
        }
      }

      if (path === '/api/v1/tags') {
        if (method === 'GET') return await handleListTags(deps, userId);
        if (method === 'POST') {
          return await handleCreateTag(deps, event, userId);
        }
      }

      const tagMatch = /^\/api\/v1\/tags\/([^/]+)$/.exec(path);
      if (tagMatch) {
        const rawSlug = tagMatch[1] ?? '';
        if (method === 'PATCH') {
          return await handleUpdateTag(deps, event, userId, rawSlug);
        }
        if (method === 'DELETE') {
          return await handleDeleteTag(deps, userId, rawSlug);
        }
      }

      if (path === '/api/v1/sync' && method === 'GET') {
        return await handleSyncDelta(deps, event, userId);
      }

      if (path === '/api/v1/sync/mutations' && method === 'POST') {
        return await handleSyncMutations(deps, event, userId);
      }

      return errorResponse(404, 'NOT_FOUND', `Route not found: ${method} ${path}`);
    } catch (err) {
      if (err instanceof HttpError) {
        return errorResponse(err.statusCode, err.code, err.message, err.details);
      }

      console.error(
        JSON.stringify({
          level: 'error',
          event: 'api_core_unhandled_error',
          method,
          path,
          userId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return errorResponse(500, 'INTERNAL_ERROR', 'Internal server error');
    }
  };
}

export const handler = createApiCoreHandler();
