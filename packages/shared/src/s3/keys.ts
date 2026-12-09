function assertSegment(value: string, label: string): void {
  if (!value || value.includes('/') || value.includes('..')) {
    throw new Error(`Invalid S3 key segment for ${label}`);
  }
}

export function s3UserPrefix(userId: string): string {
  assertSegment(userId, 'userId');
  return `users/${userId}/`;
}

export function s3ItemPrefix(userId: string, itemId: string): string {
  assertSegment(userId, 'userId');
  assertSegment(itemId, 'itemId');
  return `users/${userId}/items/${itemId}/`;
}

export function s3ArticleHtmlKey(userId: string, itemId: string): string {
  return `${s3ItemPrefix(userId, itemId)}article.html`;
}

export function s3ArticleTextKey(userId: string, itemId: string): string {
  return `${s3ItemPrefix(userId, itemId)}article.txt`;
}

export function s3OriginalPdfKey(userId: string, itemId: string): string {
  return `${s3ItemPrefix(userId, itemId)}original.pdf`;
}
