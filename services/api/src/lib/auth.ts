import type { APIGatewayProxyEventV2 } from 'aws-lambda';

interface JwtAuthorizerContext {
  jwt?: {
    claims?: Record<string, string | number | boolean | string[]>;
  };
}

function getJwtClaims(
  event: APIGatewayProxyEventV2,
): Record<string, string | number | boolean | string[]> | undefined {
  const requestContext = event.requestContext as APIGatewayProxyEventV2['requestContext'] & {
    authorizer?: JwtAuthorizerContext;
  };
  return requestContext.authorizer?.jwt?.claims;
}

/**
 * Extracts the Cognito subject (`sub`) exclusively from API Gateway's verified
 * JWT authorizer context. Never trusts headers, query strings, or body fields.
 */
export function getAuthenticatedUserId(
  event: APIGatewayProxyEventV2,
): string | null {
  const sub = getJwtClaims(event)?.sub;
  if (typeof sub !== 'string' || sub.trim().length === 0) {
    return null;
  }
  return sub;
}

export function getAuthenticatedUserEmail(
  event: APIGatewayProxyEventV2,
): string | null {
  const email = getJwtClaims(event)?.email;
  if (typeof email !== 'string' || email.trim().length === 0) {
    return null;
  }
  return email;
}
