import {
  type ManualContentFormat,
  OMNI_LIMITS,
  sha256Hex,
} from '@omni/shared';
import { parseHTML } from 'linkedom';
import sanitizeHtml from 'sanitize-html';

const ALLOWED_TAGS = [
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'figure',
  'figcaption',
  'img',
  'a',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'em',
  'strong',
  'hr',
  'sup',
  'sub',
  'br',
  'del',
  's',
  'span',
  'div',
];

const BLOCK_LEVEL_TAGS = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'UL',
  'OL',
  'FIGURE',
  'TABLE',
  'HR',
]);

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ['href', 'title', 'rel', 'target'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
    code: ['class'],
    pre: ['class'],
    th: ['colspan', 'rowspan', 'scope'],
    td: ['colspan', 'rowspan'],
    '*': ['data-omni-block'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: {
    a: ['http', 'https', 'mailto'],
    img: ['http', 'https'],
  },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...attribs,
        rel: 'noopener noreferrer',
        target: '_blank',
      },
    }),
    img: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...attribs,
        loading: 'lazy',
      },
    }),
  },
};

export interface ProcessedArticleContent {
  html: string;
  text: string;
  wordCount: number;
  estimatedReadMinutes: number;
  contentHash: string;
  blockCount: number;
}

export function sanitizeArticleHtml(rawHtml: string): string {
  return sanitizeHtml(rawHtml, SANITIZE_OPTIONS);
}

interface SimpleElement {
  tagName: string;
  children: SimpleElement[];
  textContent: string | null;
  setAttribute(name: string, value: string): void;
}

function tagReadableBlocks(container: SimpleElement): number {
  let index = 0;

  function walk(node: SimpleElement): void {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toUpperCase();
      if (BLOCK_LEVEL_TAGS.has(tag)) {
        child.setAttribute('data-omni-block', String(index));
        index += 1;
      } else if (tag === 'DIV') {
        const hasBlockChildren = Array.from(child.children).some(
          (grand) =>
            BLOCK_LEVEL_TAGS.has(grand.tagName.toUpperCase()) ||
            grand.tagName.toUpperCase() === 'DIV',
        );
        if (hasBlockChildren) {
          walk(child);
        } else if ((child.textContent ?? '').trim().length > 0) {
          child.setAttribute('data-omni-block', String(index));
          index += 1;
        }
      } else if (child.children.length > 0) {
        walk(child);
      }
    }
  }

  walk(container);
  return index;
}

export function computeWordCount(plainText: string): number {
  const trimmed = plainText.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function computeEstimatedReadMinutes(wordCount: number): number {
  if (wordCount <= 0) return 0;
  return Math.max(1, Math.ceil(wordCount / OMNI_LIMITS.WORDS_PER_MINUTE));
}

export async function sanitizeAndAnnotateHtml(
  rawHtml: string,
): Promise<ProcessedArticleContent> {
  const clean = sanitizeArticleHtml(rawHtml);
  const { document } = parseHTML(`<div id="omni-root">${clean}</div>`);
  const root = document.getElementById('omni-root');

  const blockCount = root
    ? tagReadableBlocks(root as unknown as SimpleElement)
    : 0;
  const annotatedHtml = root ? root.innerHTML.trim() : clean.trim();
  const plainText = (root?.textContent ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const wordCount = computeWordCount(plainText);
  const estimatedReadMinutes = computeEstimatedReadMinutes(wordCount);
  const contentHash = await sha256Hex(annotatedHtml);

  return {
    html: annotatedHtml,
    text: plainText,
    wordCount,
    estimatedReadMinutes,
    contentHash,
    blockCount,
  };
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2">$1</a>',
  );
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  return out;
}

export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];
  let listMode: 'ul' | 'ol' | null = null;
  let paragraphLines: string[] = [];

  function flushParagraph(): void {
    if (paragraphLines.length > 0) {
      htmlParts.push(
        `<p>${paragraphLines.map(renderInlineMarkdown).join('<br />')}</p>`,
      );
      paragraphLines = [];
    }
  }

  function flushList(): void {
    if (listMode) {
      htmlParts.push(`</${listMode}>`);
      listMode = null;
    }
  }

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      flushParagraph();
      flushList();
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLines = [];
      } else {
        htmlParts.push(
          `<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`,
        );
        inCodeBlock = false;
        codeLines = [];
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (trimmed.length === 0) {
      flushParagraph();
      flushList();
      continue;
    }

    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      flushParagraph();
      flushList();
      htmlParts.push('<hr />');
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const level = headingMatch[1]?.length ?? 2;
      const text = headingMatch[2] ?? '';
      htmlParts.push(`<h${level}>${renderInlineMarkdown(text)}</h${level}>`);
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      htmlParts.push(
        `<blockquote><p>${renderInlineMarkdown(quoteMatch[1] ?? '')}</p></blockquote>`,
      );
      continue;
    }

    const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      flushParagraph();
      if (listMode !== 'ul') {
        flushList();
        listMode = 'ul';
        htmlParts.push('<ul>');
      }
      htmlParts.push(`<li>${renderInlineMarkdown(ulMatch[1] ?? '')}</li>`);
      continue;
    }

    const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      flushParagraph();
      if (listMode !== 'ol') {
        flushList();
        listMode = 'ol';
        htmlParts.push('<ol>');
      }
      htmlParts.push(`<li>${renderInlineMarkdown(olMatch[1] ?? '')}</li>`);
      continue;
    }

    flushList();
    paragraphLines.push(trimmed);
  }

  if (inCodeBlock) {
    htmlParts.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  flushParagraph();
  flushList();

  return htmlParts.join('\n');
}

function plainTextToHtml(text: string): string {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  return blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

export async function processManualContent(
  content: string,
  format: ManualContentFormat,
): Promise<ProcessedArticleContent> {
  const rawHtml =
    format === 'html'
      ? content
      : format === 'markdown'
        ? markdownToHtml(content)
        : plainTextToHtml(content);

  return await sanitizeAndAnnotateHtml(rawHtml);
}
