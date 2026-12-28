import { parseXStatusUrl } from '@omni/shared';
import { describe, expect, it, vi } from 'vitest';
import type { SafeFetchOptions, SafeFetchResult } from '../src/extract/ssrf.js';
import {
  FXTWITTER_STATUS_ENDPOINT,
  X_FETCH_TIMEOUT_MS,
  extractXPost,
  renderXStatus,
} from '../src/extract/x-post.js';
import { type XFixture as Fixture, loadXFixture as loadFixture } from './helpers/x-fixtures.js';

const ARTICLE_REF = parseXStatusUrl('https://x.com/AdaWrites/status/1900000000000000001')!;
const NOTE_REF = parseXStatusUrl('https://x.com/grace_h/status/1900000000000000002')!;

async function render(payload: unknown, ref = ARTICLE_REF) {
  const result = await renderXStatus(payload, ref);
  if (!result.ok) throw new Error(result.error);
  return result.article;
}

function jsonResponse(body: unknown, status = 200): SafeFetchResult {
  return {
    finalUrl: FXTWITTER_STATUS_ENDPOINT,
    status,
    contentType: 'application/json',
    body: new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

describe('renderXStatus for X Articles', () => {
  it('renders title, author, formatting, links, and media', async () => {
    const article = await render(loadFixture('x-article'));
    const { html, text } = article.content;

    expect(article.title).toBe('Notes on Reading Tools');
    expect(article.author).toBe('Ada Writes (@AdaWrites)');
    expect(article.siteName).toBe('X');
    expect(article.excerpt).toBe('Reading tools should be quiet and fast.');
    expect(article.canonicalUrl).toBe('https://x.com/adawrites/status/1900000000000000001');

    expect(html).toContain('src="https://pbs.twimg.com/media/cover.jpg"');
    expect(html).toMatch(/<h2[^>]*>Why it matters<\/h2>/);
    expect(html).toMatch(/<ol[^>]*>\s*<li><em>Speed<\/em><\/li>\s*<li>Calm<\/li>\s*<\/ol>/);
    expect(html).toMatch(/<ul[^>]*>\s*<li>Offline<\/li>\s*<\/ul>/);
    expect(html).toContain('src="https://pbs.twimg.com/media/chart.png"');
    expect(html).toContain('<figcaption>Figure 1</figcaption>');
    expect(html).toContain('src="https://pbs.twimg.com/media/thumb.jpg"');
    expect(html).toContain('Watch video');
    expect(html).toMatch(/<blockquote[^>]*><p>Less is more.<\/p><\/blockquote>/);
    expect(html).toMatch(/<hr/);
    expect(html).toContain('href="https://x.com/i/status/1800000000000000000"');
    expect(html).toMatch(/<pre[^>]*><code>const x = 1;<\/code><\/pre>/);
    expect(text).toContain('Thanks 🤝');
    expect(text).not.toContain('Some notes');
    expect(article.content.blockCount).toBeGreaterThan(8);
  });

  it('applies offsets by code point and keeps one link across styled runs', async () => {
    const { content } = await render(loadFixture('x-article'));
    expect(content.html).toMatch(
      /📚 <a href="https:\/\/example\.com\/tools"[^>]*><strong>Reading<\/strong> tools<\/a> should/,
    );
  });

  it('accepts object-shaped entity maps', async () => {
    const fixture = loadFixture('x-article');
    const content = fixture.status.article.content;
    content.entityMap = Object.fromEntries(
      content.entityMap.map((e: Fixture) => [e.key, e.value]),
    );
    const { content: out } = await render(fixture);
    expect(out.html).toContain('href="https://example.com/tools"');
  });

  it('skips malformed blocks, ranges, and missing media', async () => {
    const fixture = loadFixture('x-article');
    const article = fixture.status.article;
    article.cover_media = {};
    article.media_entities = [null, { media_id: 5 }];
    article.content.blocks.unshift(null, 42, { type: 'unstyled', text: 7 });
    article.content.blocks.push({
      type: 'mystery',
      text: 'Tail',
      inlineStyleRanges: [null, { offset: -1, length: 2, style: 'Bold' }, { offset: 2, length: 99, style: 'Bold' }, { offset: 0, length: 1, style: 'constructor' }],
      entityRanges: [{ key: 999, offset: 0, length: 2 }],
    });
    const { content } = await render(fixture);
    expect(content.html).not.toContain('<img');
    expect(content.html).toContain('Figure 1');
    expect(content.html).toMatch(/Ta<strong>il<\/strong>/);
  });

  it('escapes markup and drops unsafe URLs', async () => {
    const fixture = loadFixture('x-article');
    const article = fixture.status.article;
    article.cover_media.media_info.original_img_url = 'javascript:alert(1)';
    article.media_entities[0].media_info.original_img_url = 'http://insecure.test/a.png';
    article.content.entityMap[0].value.data.url = 'javascript:alert(1)';
    article.content.blocks.push({
      type: 'unstyled',
      text: '<script>alert(1)</script><img src=x onerror=alert(1)>',
    });
    const { content } = await render(fixture);
    expect(content.html).not.toContain('<script');
    expect(content.html).not.toContain('javascript:');
    expect(content.html).not.toContain('insecure.test');
    expect(content.html).toContain('&lt;script&gt;');
  });

  it('fails when the article body is missing', async () => {
    const fixture = loadFixture('x-article');
    fixture.status.article.content.blocks = [];
    expect(await renderXStatus(fixture, ARTICLE_REF)).toEqual({
      ok: false,
      error: 'article_body_missing',
    });
  });
});

describe('renderXStatus for note tweets', () => {
  it('renders the full post with facets, media, and quote', async () => {
    const post = await render(loadFixture('x-note-tweet'), NOTE_REF);
    const { html, text } = post.content;

    expect(post.title).toBe('🚀 A long post about building readers');
    expect(post.author).toBe('Grace H (@grace_h)');
    expect(html).toContain('<strong>A long post about building readers</strong>');
    expect(html).toMatch(/<a href="https:\/\/x\.com\/grace"[^>]*>@grace<\/a>/);
    expect(html).toMatch(/<a href="https:\/\/example\.com\/long-read"[^>]*>example\.com\/long-read<\/a>/);
    expect(html).toMatch(/<br ?\/?>Second line &amp; more\./);
    expect(html).toContain('<em>Closing thoughts.</em>');
    expect(html).not.toContain('t.co/');
    expect(text.match(/This paragraph keeps going/g)).toHaveLength(8);
    expect(html).toContain('alt="A desk"');
    expect(html).toContain('src="https://pbs.twimg.com/v.jpg"');
    expect(html).not.toContain('v.mp4');
    expect(html).toMatch(/<blockquote[^>]*>[\s\S]*Linus \(@linus\)[\s\S]*Quoted idea[\s\S]*<\/blockquote>/);
  });

  it('falls back to plain text when raw_text is absent and shortens long titles', async () => {
    const fixture = loadFixture('x-note-tweet');
    delete fixture.status.raw_text;
    delete fixture.status.quote;
    fixture.status.media = null;
    fixture.status.text = 'word '.repeat(100);
    const post = await render(fixture, NOTE_REF);
    expect(post.title.length).toBeLessThanOrEqual(90);
    expect(post.title.endsWith('…')).toBe(true);
    expect(post.content.wordCount).toBe(100);
  });

  it('keeps media-only posts and marks unavailable quotes', async () => {
    const fixture = loadFixture('x-note-tweet');
    fixture.status.text = '';
    fixture.status.quote = { type: 'tombstone', id: '1800000000000000005' };
    const post = await render(fixture, NOTE_REF);
    expect(post.title).toBe('Grace H on X');
    expect(post.content.html).toContain('View post on X');
    expect(post.content.html).toContain('Quoted post is unavailable');
  });

  it('renders polls', async () => {
    const fixture = loadFixture('x-note-tweet');
    fixture.status.poll = { choices: [{ label: 'Yes', percentage: 60.4 }, { label: 3 }] };
    const post = await render(fixture, NOTE_REF);
    expect(post.content.html).toContain('<li>Yes (60%)</li>');
  });
});

describe('renderXStatus validation', () => {
  it.each([
    [null, 'invalid_payload'],
    [[], 'invalid_payload'],
    [{ code: 404, status: null }, 'api_code_404'],
    [{ code: 200, status: null }, 'status_unavailable'],
    [{ code: 200, status: { type: 'tombstone', id: ARTICLE_REF.id } }, 'status_unavailable'],
    [{ code: 200, status: { type: 'status', id: '12345', text: 'hi' } }, 'status_id_mismatch'],
    [{ code: 200, status: { type: 'status', id: ARTICLE_REF.id, text: '' } }, 'empty_post'],
  ])('rejects %j', async (payload, error) => {
    expect(await renderXStatus(payload, ARTICLE_REF)).toEqual({ ok: false, error });
  });

  it('tolerates a missing author', async () => {
    const post = await render(
      { code: 200, status: { type: 'status', id: ARTICLE_REF.id, text: 'Hello' } },
    );
    expect(post.author).toBeUndefined();
    expect(post.title).toBe('Hello');
  });
});

describe('extractXPost', () => {
  it('requests the FxTwitter status endpoint with bounded fetch options', async () => {
    const fetcher = vi.fn(async (_url: string, _options?: SafeFetchOptions) =>
      jsonResponse(loadFixture('x-article')),
    );
    const result = await extractXPost(ARTICLE_REF, fetcher, { timeoutMs: 60_000 });
    expect(result.ok).toBe(true);
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe(`${FXTWITTER_STATUS_ENDPOINT}${ARTICLE_REF.id}`);
    expect(options?.timeoutMs).toBe(X_FETCH_TIMEOUT_MS);
    expect(options?.maxBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  });

  it('reports HTTP, JSON, and network failures', async () => {
    expect(await extractXPost(ARTICLE_REF, async () => jsonResponse({}, 503))).toEqual({
      ok: false,
      error: 'http_503',
    });
    expect(await extractXPost(ARTICLE_REF, async () => jsonResponse('<html>'))).toEqual({
      ok: false,
      error: 'invalid_json',
    });
    expect(
      await extractXPost(ARTICLE_REF, async () => {
        throw new Error('socket hang up');
      }),
    ).toEqual({ ok: false, error: 'socket hang up' });
  });

  it('times out a stalled fetch', async () => {
    const result = await extractXPost(
      ARTICLE_REF,
      () => new Promise<SafeFetchResult>(() => undefined),
      { timeoutMs: 20 },
    );
    expect(result).toEqual({ ok: false, error: 'timed out after 20ms' });
  });
});
