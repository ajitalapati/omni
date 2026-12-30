import {
  type CreateCollectionResponse,
  type DeleteCollectionResponse,
  type ListCollectionsResponse,
  type UpdateCollectionResponse,
  createCollectionRequestSchema,
  updateCollectionRequestSchema,
} from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import type { ApiDependencies } from '../lib/clients.js';
import { assertUlid, jsonResponse, parseJsonBody } from '../lib/http.js';
import { nowIso } from '../lib/time.js';

function assertCollectionId(collectionId: string): string {
  return assertUlid(collectionId, 'collectionId');
}

export async function handleListCollections(
  deps: ApiDependencies,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const collections = await deps.repo.listCollections(userId);
  const body: ListCollectionsResponse = { collections };
  return jsonResponse(200, body);
}

export async function handleCreateCollection(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const input = parseJsonBody(event, createCollectionRequestSchema);
  const now = nowIso(deps);
  const collection = await deps.repo.createCollection(userId, input, now);
  const body: CreateCollectionResponse = { collection };
  return jsonResponse(201, body);
}

export async function handleUpdateCollection(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
  collectionId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertCollectionId(collectionId);
  const input = parseJsonBody(event, updateCollectionRequestSchema);
  const now = nowIso(deps);
  const collection = await deps.repo.updateCollection(
    userId,
    collectionId,
    input,
    now,
  );
  const body: UpdateCollectionResponse = { collection };
  return jsonResponse(200, body);
}

export async function handleDeleteCollection(
  deps: ApiDependencies,
  userId: string,
  collectionId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  assertCollectionId(collectionId);
  const now = nowIso(deps);
  const result = await deps.repo.softDeleteCollection(
    userId,
    collectionId,
    now,
  );
  const body: DeleteCollectionResponse = {
    deleted: true,
    collectionId: result.collectionId,
    deletedAt: result.deletedAt,
  };
  return jsonResponse(200, body);
}
