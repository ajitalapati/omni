import { readerPrefsSchema } from '@omni/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { MockDemoApiClient } from '../src/api/mock-client';
import { ArticleReader } from '../src/components/ArticleReader';
import { clearUserDatabase, omniDb } from '../src/db/omni-db';

describe('Omni PWA UI components', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await clearUserDatabase(omniDb);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new Error('no network in unit test'),
    );
  });

  it('shows Cognito SRP sign-in with Try Demo Mode button and loads seeded demo library', async () => {
    render(<App disableAutoDemo />);

    const demoBtn = await screen.findByRole('button', {
      name: /try demo mode/i,
    });
    fireEvent.click(demoBtn);

    expect(
      await screen.findByText(/Zero-Idle Serverless Architecture/i),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText(/Syncing/i)).not.toBeInTheDocument();
    });

    // Instant local search filters items by keyword
    const searchInput = screen.getByLabelText(/search library/i);
    fireEvent.change(searchInput, { target: { value: 'Subscriber-Only' } });

    expect(
      screen.getByText(/Subscriber-Only Analysis/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Zero-Idle Serverless Architecture/i),
    ).not.toBeInTheDocument();
  });

  it('renders FALLBACK card for paywalled URL and switches to clean reader after manual paste', async () => {
    const api = new MockDemoApiClient();
    const syncRes = await api.sync({});
    const fallbackChange = syncRes.changes.find(
      (c) =>
        c.entityType === 'ITEM' && c.entity.extractionStatus === 'FALLBACK',
    );
    expect(fallbackChange?.entityType).toBe('ITEM');
    if (!fallbackChange || fallbackChange.entityType !== 'ITEM') return;

    const fallbackItem = fallbackChange.entity;
    const onItemUpdated = vi.fn();

    const { rerender } = render(
      <ArticleReader
        item={fallbackItem}
        api={api}
        online
        prefs={readerPrefsSchema.parse({})}
        onUpdatePrefs={vi.fn()}
        onSaveProgress={vi.fn(async () => undefined)}
        onChangeStatus={vi.fn(async () => undefined)}
        onOpenMeta={vi.fn()}
        onBack={vi.fn()}
        onItemUpdated={onItemUpdated}
      />,
    );

    expect(
      screen.getByText(/Clean reader extraction unavailable/i),
    ).toBeInTheDocument();
    const originalLinks = screen.getAllByRole('link', {
      name: /open original/i,
    });
    expect(originalLinks.length).toBeGreaterThanOrEqual(1);
    expect(originalLinks[0]).toHaveAttribute('href', fallbackItem.sourceUrl);

    fireEvent.click(screen.getByRole('button', { name: /paste text/i }));
    const textarea = screen.getByLabelText(/paste article content/i);
    fireEvent.change(textarea, {
      target: {
        value:
          '# Clean Pasted Copy\n\nThis is a clean reader copy pasted by the user.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /save reader copy/i }));

    await waitFor(() => {
      expect(onItemUpdated).toHaveBeenCalled();
    });

    const updatedItem = onItemUpdated.mock.calls[0]?.[0];
    expect(updatedItem.extractionStatus).toBe('READY');

    rerender(
      <ArticleReader
        item={updatedItem}
        api={api}
        online
        prefs={readerPrefsSchema.parse({})}
        onUpdatePrefs={vi.fn()}
        onSaveProgress={vi.fn(async () => undefined)}
        onChangeStatus={vi.fn(async () => undefined)}
        onOpenMeta={vi.fn()}
        onBack={vi.fn()}
        onItemUpdated={onItemUpdated}
      />,
    );

    expect(
      await screen.findByText(/This is a clean reader copy pasted by the user/i),
    ).toBeInTheDocument();
  });

  it('does not re-resume article scroll when saved progress updates mid-read', async () => {
    const api = new MockDemoApiClient();
    const syncRes = await api.sync({});
    const readyChange = syncRes.changes.find(
      (c) =>
        c.entityType === 'ITEM' &&
        c.entity.extractionStatus === 'READY' &&
        c.entity.type === 'URL',
    );
    expect(readyChange?.entityType).toBe('ITEM');
    if (!readyChange || readyChange.entityType !== 'ITEM') return;

    const item = {
      ...readyChange.entity,
      progress: {
        percent: 20,
        anchorIndex: 2,
        scrollRatio: 0.2,
        updatedAt: '2026-12-18T00:00:00.000Z',
        deviceId: 'test-phone',
      },
    };

    await omniDb.articleBodies.put({
      itemId: item.id,
      html: '<p>Opening paragraph for resume test.</p><p>Second block stays put while reading.</p><p>Third block is the saved anchor.</p>',
      contentHash: item.contentHash ?? null,
      cachedAt: new Date().toISOString(),
      sizeBytes: 128,
    });

    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;

    const { rerender } = render(
      <ArticleReader
        item={item}
        api={api}
        online={false}
        prefs={readerPrefsSchema.parse({})}
        onUpdatePrefs={vi.fn()}
        onSaveProgress={vi.fn(async () => undefined)}
        onChangeStatus={vi.fn(async () => undefined)}
        onOpenMeta={vi.fn()}
        onBack={vi.fn()}
        onItemUpdated={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(/Third block is the saved anchor/i),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
    const resumeCalls = scrollIntoView.mock.calls.length;

    rerender(
      <ArticleReader
        item={{
          ...item,
          progress: {
            percent: 64,
            anchorIndex: 1,
            scrollRatio: 0.64,
            updatedAt: '2026-12-18T00:00:03.000Z',
            deviceId: 'test-phone',
          },
        }}
        api={api}
        online={false}
        prefs={readerPrefsSchema.parse({})}
        onUpdatePrefs={vi.fn()}
        onSaveProgress={vi.fn(async () => undefined)}
        onChangeStatus={vi.fn(async () => undefined)}
        onOpenMeta={vi.fn()}
        onBack={vi.fn()}
        onItemUpdated={vi.fn()}
      />,
    );

    expect(screen.getByText(/Block #1/i)).toBeInTheDocument();
    expect(scrollIntoView.mock.calls.length).toBe(resumeCalls);
  });

  it('allows adding a new URL from the Quick Add modal in Demo Mode', async () => {
    render(<App disableAutoDemo />);

    fireEvent.click(
      await screen.findByRole('button', { name: /try demo mode/i }),
    );
    await screen.findByText(/Zero-Idle Serverless Architecture/i);
    await waitFor(() => {
      expect(screen.queryByText(/Syncing/i)).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^add url$/i }));
    fireEvent.change(screen.getByLabelText(/^url$/i), {
      target: { value: 'https://example.org/new-offline-essay' },
    });
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: 'New Offline Essay' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save to inbox/i }));

    expect(
      (await screen.findAllByText('New Offline Essay')).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
