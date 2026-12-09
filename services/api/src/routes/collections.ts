import {
  type CreateCollectionResponse,
  type DeleteCollectionResponse,
  type ListCollectionsResponse,
  type UpdateCollectionResponse,
  createCollectionRequestSchema,
  isValidUlid,
  updateCollectionRequestSchema,
} from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import type { ApiDependencies } from '../lib/clients.js';
import { HttpError, jsonResponse, parseJsonBody } from '../lib/http.js';

function assertCollectionId(collectionId: string): string {
  if (!isValidUlid(collectionId)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `Invalid collectionId: ${collectionId}`,
    );
  }
  return collectionId;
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
  const now = deps.now?.() ?? new Date().toISOString();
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
  const now = deps.now?.() ?? new Date().toISOString();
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
  const now = deps.now?.() ?? new Date().toISOString();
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
