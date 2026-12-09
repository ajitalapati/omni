import {
  type ReaderPrefs,
  type UserProfile,
  readerPrefsSchema,
} from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { z } from 'zod';
import type { ApiDependencies } from '../lib/clients.js';
import { jsonResponse, parseJsonBody } from '../lib/http.js';

const DEFAULT_READER_PREFS: ReaderPrefs = readerPrefsSchema.parse({});

const updateProfileRequestSchema = z
  .object({
    readerPrefs: readerPrefsSchema.partial().optional(),
  })
  .refine(
    (payload) => payload.readerPrefs !== undefined,
    'readerPrefs must be provided',
  );

export async function handleGetProfile(
  deps: ApiDependencies,
  userId: string,
  email: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const existing = await deps.repo.getProfile(userId);
  const now = deps.now?.() ?? new Date().toISOString();
  const profile: UserProfile = existing ?? {
    userId,
    email,
    readerPrefs: DEFAULT_READER_PREFS,
    storageBytesUsed: 0,
    updatedAt: now,
  };
  return jsonResponse(200, { profile });
}

export async function handlePatchProfile(
  deps: ApiDependencies,
  event: APIGatewayProxyEventV2,
  userId: string,
  email: string,
): Promise<APIGatewayProxyStructuredResultV2> {
  const body = parseJsonBody(event, updateProfileRequestSchema);
  const now = deps.now?.() ?? new Date().toISOString();
  const profile = await deps.repo.upsertProfile(
    userId,
    email,
    body.readerPrefs ?? {},
    now,
  );
  return jsonResponse(200, { profile });
}
