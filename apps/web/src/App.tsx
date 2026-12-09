import { type HealthResponse, healthResponseSchema } from '@omni/shared';
import { useEffect, useState } from 'react';
import { type LoadedRuntimeConfig, loadRuntimeConfig } from './config';

type HealthState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; data: HealthResponse }
  | { status: 'error'; message: string };

export function App() {
  const [configState, setConfigState] = useState<LoadedRuntimeConfig | null>(
    null,
  );
  const [health, setHealth] = useState<HealthState>({ status: 'idle' });

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const loaded = await loadRuntimeConfig();
      if (cancelled) return;
      setConfigState(loaded);

      const apiBase = loaded.config?.apiBaseUrl ?? '/api/v1';
      setHealth({ status: 'loading' });
      try {
        const res = await fetch(`${apiBase}/health`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const parsed = healthResponseSchema.parse(await res.json());
        if (!cancelled) {
          setHealth({ status: 'ok', data: parsed });
        }
      } catch (err) {
        if (!cancelled) {
          setHealth({
            status: 'error',
            message: err instanceof Error ? err.message : 'Unavailable',
          });
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="shell">
      <header className="header">
        <span className="badge">Omni</span>
        <h1>Personal Reading Library</h1>
        <p className="subtitle">
          Offline-capable reader for saved articles and PDFs.
        </p>
      </header>

      <section className="card">
        <h2>Runtime Status</h2>
        <dl className="status-list">
          <div>
            <dt>Config</dt>
            <dd>
              {configState === null
                ? 'Loading...'
                : configState.source === 'unconfigured'
                  ? 'Local dev (no /config.json)'
                  : `${configState.config.region} (${configState.source})`}
            </dd>
          </div>
          <div>
            <dt>API Health</dt>
            <dd>
              {health.status === 'idle' || health.status === 'loading'
                ? 'Checking...'
                : health.status === 'ok'
                  ? `OK (${health.data.stage})`
                  : `Offline / unreachable (${health.message})`}
            </dd>
          </div>
        </dl>
      </section>
    </main>
  );
}
