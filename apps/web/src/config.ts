import { type RuntimeConfig, runtimeConfigSchema } from '@omni/shared';

const CONFIG_STORAGE_KEY = 'omni.runtimeConfig.v1';

export type LoadedRuntimeConfig =
  | { source: 'network' | 'cache'; config: RuntimeConfig }
  | { source: 'unconfigured'; config: null };

export async function loadRuntimeConfig(
  fetchImpl: typeof fetch = fetch,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof window !==
  'undefined'
    ? window.localStorage
    : null,
): Promise<LoadedRuntimeConfig> {
  try {
    const response = await fetchImpl('/config.json', { cache: 'no-store' });
    if (response.ok) {
      const json: unknown = await response.json();
      const parsed = runtimeConfigSchema.safeParse(json);
      if (parsed.success) {
        storage?.setItem(CONFIG_STORAGE_KEY, JSON.stringify(parsed.data));
        return { source: 'network', config: parsed.data };
      }
    }
  } catch {
    // Offline or local dev without /config.json; fall back to cached config below.
  }

  const cached = storage?.getItem(CONFIG_STORAGE_KEY);
  if (cached) {
    try {
      const parsed = runtimeConfigSchema.safeParse(JSON.parse(cached));
      if (parsed.success) {
        return { source: 'cache', config: parsed.data };
      }
    } catch {
      // Ignore corrupted local cache.
    }
  }

  return { source: 'unconfigured', config: null };
}
