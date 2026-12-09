import { describe, expect, it } from 'vitest';
import { loadRuntimeConfig } from '../src/config';

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('loadRuntimeConfig', () => {
  it('fetches, validates, and caches /config.json from network', async () => {
    const storage = makeMemoryStorage();
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          region: 'us-east-1',
          userPoolId: 'us-east-1_abc123',
          userPoolClientId: 'client-xyz',
          apiBaseUrl: '/api/v1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const result = await loadRuntimeConfig(mockFetch, storage);
    expect(result.source).toBe('network');
    expect(result.config?.userPoolId).toBe('us-east-1_abc123');

    const offlineResult = await loadRuntimeConfig(async () => {
      throw new Error('offline');
    }, storage);
    expect(offlineResult.source).toBe('cache');
    expect(offlineResult.config?.userPoolClientId).toBe('client-xyz');
  });

  it('returns unconfigured when offline and cache is empty', async () => {
    const storage = makeMemoryStorage();
    const result = await loadRuntimeConfig(async () => {
      throw new Error('offline');
    }, storage);
    expect(result).toEqual({ source: 'unconfigured', config: null });
  });
});
