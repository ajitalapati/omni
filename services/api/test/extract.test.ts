import { describe, expect, it } from 'vitest';
import {
  extractArticleFromHtml,
  isPdfMagicHeader,
} from '../src/extract/article.js';
import {
  processManualContent,
  sanitizeArticleHtml,
} from '../src/extract/sanitize.js';

describe('sanitizeArticleHtml & processManualContent', () => {
  it('strips scripts, iframes, inline event handlers, styles, and javascript: links', () => {
    const dirty = `
      <article>
        <h1 onclick="alert(1)">Clean Title</h1>
        <script>alert('xss')</script>
        <iframe src="https://evil.test/frame"></iframe>
        <style>body { display: none; }</style>
        <p style="color:red">Safe paragraph with <a href="javascript:alert(1)">bad link</a> and <a href="https://example.com/doc">good link</a>.</p>
        <img src="https://example.com/pic.png" onerror="steal()" alt="diagram" />
      </article>
    `;

    const clean = sanitizeArticleHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('<style');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('style=');
    expect(clean).toContain('Clean Title');
    expect(clean).toContain('https://example.com/doc');
    expect(clean).toContain('rel="noopener noreferrer"');
    expect(clean).toContain('loading="lazy"');
  });

  it('converts pasted plain text and markdown into safe reader HTML with word counts', async () => {
    const res = await processManualContent(
      '# My Notes\n\nFirst paragraph with **important** context.\n\n- bullet one\n- bullet two',
      'markdown',
    );
    expect(res.html).toContain('<h1 data-omni-block="0">My Notes</h1>');
    expect(res.html).toContain('<strong>important</strong>');
    expect(res.html).toContain('<li>bullet one</li>');
    expect(res.wordCount).toBeGreaterThanOrEqual(10);
    expect(res.estimatedReadMinutes).toBe(1);
    expect(res.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('extractArticleFromHtml', () => {
  it('extracts clean reader HTML, metadata, word count, and SHA-256 hash from an article page', async () => {
    const bodyParagraph =
      'Local-first software lets readers inspect saved articles and PDFs immediately without waiting for network round-trips. ';
    const html = `<!doctype html>
      <html>
        <head>
          <title>Local-First Reading Architecture</title>
          <meta name="author" content="Ada Lovelace" />
          <meta property="og:site_name" content="Engineering Notes" />
          <link rel="canonical" href="https://notes.example.com/local-first" />
        </head>
        <body>
          <nav>Top navigation clutter</nav>
          <main>
            <article>
              <h1>Local-First Reading Architecture</h1>
              <script>window.pwn = true;</script>
              <p>${bodyParagraph.repeat(6)}</p>
              <p>${bodyParagraph.repeat(6)}</p>
              <img src="/assets/diagram.png" alt="architecture" />
            </article>
          </main>
          <footer>Copyright footer</footer>
        </body>
      </html>`;

    const result = await extractArticleFromHtml(
      html,
      'https://notes.example.com/local-first?utm_source=hn',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe('Local-First Reading Architecture');
    expect(result.siteName).toBe('Engineering Notes');
    expect(result.canonicalUrl).toBe('https://notes.example.com/local-first');
    expect(result.content.html).not.toContain('<script');
    expect(result.content.html).toContain(
      'https://notes.example.com/assets/diagram.png',
    );
    expect(result.content.wordCount).toBeGreaterThan(80);
    expect(result.content.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns JS_REQUIRED fallback when page is an empty SPA shell', async () => {
    const spaHtml = `<!doctype html>
      <html>
        <head><title>App Shell</title></head>
        <body>
          <div id="__next"></div>
          <noscript>Please enable JavaScript to view this site.</noscript>
        </body>
      </html>`;

    const result = await extractArticleFromHtml(
      spaHtml,
      'https://spa.example.com/post',
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('JS_REQUIRED');
    expect(result.title).toBe('App Shell');
  });

  it('detects %PDF- magic bytes correctly', () => {
    expect(isPdfMagicHeader(new TextEncoder().encode('%PDF-1.7\n'))).toBe(true);
    expect(isPdfMagicHeader(new TextEncoder().encode('<html>'))).toBe(false);
  });
});
