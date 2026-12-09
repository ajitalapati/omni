import type { ManualContentFormat } from '@omni/shared';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ALLOWED_TAGS = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'CODE',
  'UL',
  'OL',
  'LI',
  'FIGURE',
  'FIGCAPTION',
  'IMG',
  'A',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'EM',
  'STRONG',
  'HR',
  'SUP',
  'SUB',
  'BR',
]);

function isSafeUrl(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('mailto:')
  );
}

/**
 * Sanitizes HTML safely using DOMParser allowlisting (for defense-in-depth rendering
 * and optimistic manual paste previews) and stamps top-level blocks with data-omni-block.
 */
export function sanitizeReaderHtml(rawHtml: string): string {
  if (typeof DOMParser === 'undefined') {
    return `<p data-omni-block="0">${escapeHtml(rawHtml)}</p>`;
  }

  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');

  function cleanNode(node: Node): Node | null {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent ?? '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }
    const el = node as Element;
    const tag = el.tagName.toUpperCase();

    if (
      tag === 'SCRIPT' ||
      tag === 'STYLE' ||
      tag === 'IFRAME' ||
      tag === 'OBJECT' ||
      tag === 'EMBED'
    ) {
      return null;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      const frag = document.createDocumentFragment();
      for (const child of Array.from(el.childNodes)) {
        const cleaned = cleanNode(child);
        if (cleaned) frag.appendChild(cleaned);
      }
      return frag;
    }

    const out = document.createElement(tag.toLowerCase());
    if (tag === 'A') {
      const href = el.getAttribute('href') ?? '';
      if (isSafeUrl(href)) {
        out.setAttribute('href', href);
        out.setAttribute('target', '_blank');
        out.setAttribute('rel', 'noopener noreferrer');
      }
    } else if (tag === 'IMG') {
      const src = el.getAttribute('src') ?? '';
      if (isSafeUrl(src)) {
        out.setAttribute('src', src);
        out.setAttribute('loading', 'lazy');
        const alt = el.getAttribute('alt');
        if (alt) out.setAttribute('alt', alt);
      } else {
        return null;
      }
    }

    for (const child of Array.from(el.childNodes)) {
      const cleaned = cleanNode(child);
      if (cleaned) out.appendChild(cleaned);
    }
    return out;
  }

  const wrapper = document.createElement('div');
  for (const child of Array.from(doc.body.childNodes)) {
    const cleaned = cleanNode(child);
    if (cleaned) wrapper.appendChild(cleaned);
  }

  let blockIndex = 0;
  for (const child of Array.from(wrapper.children)) {
    child.setAttribute('data-omni-block', String(blockIndex));
    blockIndex += 1;
  }

  return wrapper.innerHTML;
}

export function manualContentToHtml(
  content: string,
  format: ManualContentFormat,
): string {
  if (format === 'html') {
    return sanitizeReaderHtml(content);
  }

  const blocks = content
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  const htmlParts = blocks.map((block, index) => {
    if (format === 'markdown') {
      const headingMatch = /^(#{1,4})\s+(.+)$/.exec(block);
      if (headingMatch) {
        const level = headingMatch[1]?.length ?? 2;
        const text = headingMatch[2] ?? '';
        return `<h${level} data-omni-block="${index}">${escapeHtml(text)}</h${level}>`;
      }
      if (block.startsWith('> ')) {
        return `<blockquote data-omni-block="${index}"><p>${escapeHtml(block.replace(/^>\s?/gm, ''))}</p></blockquote>`;
      }
    }
    return `<p data-omni-block="${index}">${escapeHtml(block).replace(/\n/g, '<br />')}</p>`;
  });

  return htmlParts.join('\n');
}

export function countWordsFromHtml(html: string): number {
  const plain = html.replace(/<[^>]+>/g, ' ').trim();
  if (!plain) return 0;
  return plain.split(/\s+/).length;
}
