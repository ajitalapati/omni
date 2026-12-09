import { describe, expect, it } from 'vitest';
import { isPlaceholderConfig, loadRuntimeConfig } from '../src/config';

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
          userPoolId: 'us-east-1_RealPool99',
          userPoolClientId: '5abc123def456',
          apiBaseUrl: '/api/v1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const result = await loadRuntimeConfig(mockFetch, storage);
    expect(result.source).toBe('network');
    expect(result.isPlaceholder).toBe(false);
    expect(result.config?.userPoolId).toBe('us-east-1_RealPool99');

    const offlineResult = await loadRuntimeConfig(async () => {
      throw new Error('offline');
    }, storage);
    expect(offlineResult.source).toBe('cache');
    expect(offlineResult.isPlaceholder).toBe(false);
    expect(offlineResult.config?.userPoolClientId).toBe('5abc123def456');
  });

  it('detects placeholder / local Cognito IDs cleanly', () => {
    expect(
      isPlaceholderConfig({
        region: 'us-east-1',
        userPoolId: 'us-east-1_XXXX',
        userPoolClientId: 'client-123',
        apiBaseUrl: '/api/v1',
      }),
    ).toBe(true);
    expect(
      isPlaceholderConfig({
        region: 'us-east-1',
        userPoolId: 'us-east-1_aBcDeFg12',
        userPoolClientId: '7k2m9p4q8r1s5t3v',
        apiBaseUrl: '/api/v1',
      }),
    ).toBe(false);
  });

  it('returns unconfigured placeholder state when offline and cache is empty', async () => {
    const storage = makeMemoryStorage();
    const result = await loadRuntimeConfig(async () => {
      throw new Error('offline');
    }, storage);
    expect(result).toEqual({
      source: 'unconfigured',
      config: null,
      isPlaceholder: true,
    });
  });
});
