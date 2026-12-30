import {
  type ApiErrorCode,
  type ApiErrorResponse,
  isValidUlid,
} from '@omni/shared';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import type { ZodType, ZodTypeDef } from 'zod';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function jsonResponse<T>(
  statusCode: number,
  body: T,
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  };
}

export function errorResponse(
  statusCode: number,
  code: ApiErrorCode,
  message: string,
  details?: unknown,
): APIGatewayProxyStructuredResultV2 {
  const payload: ApiErrorResponse = {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return jsonResponse(statusCode, payload);
}

export function assertUlid(id: string, fieldName: string): string {
  if (!isValidUlid(id)) {
    throw new HttpError(400, 'BAD_REQUEST', `Invalid ${fieldName}: ${id}`);
  }
  return id;
}

export function parseQuery<Output, Input = Output>(
  event: APIGatewayProxyEventV2,
  schema: ZodType<Output, ZodTypeDef, Input>,
  message: string,
): Output {
  const parsed = schema.safeParse(event.queryStringParameters ?? {});
  if (!parsed.success) {
    throw new HttpError(400, 'BAD_REQUEST', message, parsed.error.flatten());
  }
  return parsed.data;
}

export function parseJsonBody<Output, Input = Output>(
  event: APIGatewayProxyEventV2,
  schema: ZodType<Output, ZodTypeDef, Input>,
): Output {
  if (!event.body) {
    throw new HttpError(400, 'BAD_REQUEST', 'Request body is required');
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', 'Request body must be valid JSON');
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      'Request validation failed',
      result.error.flatten(),
    );
  }
  return result.data;
}

export function parseOptionalJsonBody<Output, Input = Output>(
  event: APIGatewayProxyEventV2,
  schema: ZodType<Output, ZodTypeDef, Input>,
): Output {
  if (!event.body || event.body.trim().length === 0) {
    const result = schema.safeParse({});
    if (!result.success) {
      throw new HttpError(
        400,
        'BAD_REQUEST',
        'Request validation failed',
        result.error.flatten(),
      );
    }
    return result.data;
  }
  return parseJsonBody(event, schema);
}

export function encodeCursor(
  lastEvaluatedKey: Record<string, unknown> | undefined,
): string | null {
  if (!lastEvaluatedKey || Object.keys(lastEvaluatedKey).length === 0) {
    return null;
  }
  return Buffer.from(JSON.stringify(lastEvaluatedKey), 'utf8').toString(
    'base64url',
  );
}

export function decodeCursor(
  cursor: string | undefined,
): Record<string, unknown> | undefined {
  if (!cursor) {
    return undefined;
  }
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Cursor must be a JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', 'Invalid pagination cursor');
  }
}
