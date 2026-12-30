import type { Item } from '@omni/shared';
import type { ApiDependencies } from './clients.js';

export async function createUrlItemAndEnqueue(
  deps: ApiDependencies,
  userId: string,
  params: {
    itemId?: string;
    sourceUrl: string;
    canonicalUrl: string;
    urlHash: string;
    title: string;
    siteName?: string;
    collectionId?: string | null;
    tags?: string[];
    now: string;
  },
): Promise<{ item: Item; deduplicated: boolean }> {
  const { item, deduplicated } = await deps.repo.createUrlItem(userId, params);
  if (!deduplicated) {
    await deps.queue.enqueueUrlIngest({
      userId,
      itemId: item.id,
      url: params.canonicalUrl,
      requestedAt: params.now,
      reason: 'INITIAL',
    });
  }
  return { item, deduplicated };
}
