import {
  type DeleteTagResponse,
  type ListTagsResponse,
  OMNI_LIMITS,
  type UpdateTagResponse,
  normalizeTagSlug,
  updateTagRequestSchema,
} from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { z } from 'zod';
import type { ApiDependencies } from '../lib/clients.js';
import { HttpError, jsonResponse, parseJsonBody } from '../lib/http.js';

const createTagRequestSchema = z.object({
  label: z.string().trim().min(1).max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH),
  slug: z.string().trim().min(1).max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH).optional(),
  color: z.string().trim().max(32).optional(),
});

function safeDecodeSlug(raw: string): string {
  try {
    return normalizeTagSlug(decodeURIComponent(raw));
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', `Invalid tag slug: ${raw}`);
  }
}

export async function handleListTags(
  deps: ApiDependencies,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const tags = await deps.repo.listTags(userId);
  const body: ListTagsResponse = { tags };
  return jsonResponse(200, body);
}

export async function handleCreateTag(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const input = parseJsonBody(event, createTagRequestSchema);
  const now = deps.now?.() ?? new Date().toISOString();
  try {
    const tag = await deps.repo.upsertTag(userId, input, now);
    const body: UpdateTagResponse = { tag };
    return jsonResponse(201, body);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(
      400,
      'BAD_REQUEST',
      err instanceof Error ? err.message : 'Invalid tag input',
    );
  }
}

export async function handleUpdateTag(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
  rawSlug: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const slug = safeDecodeSlug(rawSlug);
  const input = parseJsonBody(event, updateTagRequestSchema);
  const now = deps.now?.() ?? new Date().toISOString();
  const tag = await deps.repo.updateTag(userId, slug, input, now);
  const body: UpdateTagResponse = { tag };
  return jsonResponse(200, body);
}

export async function handleDeleteTag(
  deps: ApiDependencies,
  userId: string,
  rawSlug: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const slug = safeDecodeSlug(rawSlug);
  const now = deps.now?.() ?? new Date().toISOString();
  const result = await deps.repo.softDeleteTag(userId, slug, now);
  const body: DeleteTagResponse = {
    deleted: true,
    slug: result.slug,
    deletedAt: result.deletedAt,
  };
  return jsonResponse(200, body);
}
