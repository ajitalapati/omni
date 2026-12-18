const SKIP_BIONIC_TAGS = new Set([
  'PRE',
  'CODE',
  'KBD',
  'SAMP',
  'SCRIPT',
  'STYLE',
  'STRONG',
  'B',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
]);

const WORD_REGEX = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;

export function getBionicPrefixLength(word: string): number {
  const len = word.length;
  if (len <= 2) return 1;
  if (len <= 5) return 2;
  if (len <= 7) return 3;
  return Math.ceil(len * 0.45);
}

/**
 * Applies Bionic Reading formatting to sanitized reader HTML by wrapping the
 * fixation prefix of each word in `<b class="omni-bionic-lead">`.
 * Leaves code blocks, inline code, headings, and existing bold tags untouched.
 */
export function applyBionicFormatting(sanitizedHtml: string): string {
  if (typeof DOMParser === 'undefined') {
    return sanitizedHtml;
  }

  const doc = new DOMParser().parseFromString(sanitizedHtml, 'text/html');

  function transformNode(node: Node): void {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (SKIP_BIONIC_TAGS.has(el.tagName.toUpperCase())) {
        return;
      }
      for (const child of Array.from(el.childNodes)) {
        transformNode(child);
      }
      return;
    }

    if (node.nodeType !== Node.TEXT_NODE) {
      return;
    }

    const text = node.textContent ?? '';
    if (!text.trim()) {
      return;
    }

    WORD_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null = WORD_REGEX.exec(text);
    if (!match) {
      return;
    }

    const frag = doc.createDocumentFragment();
    let lastIndex = 0;

    while (match !== null) {
      const word = match[0];
      const start = match.index;

      if (start > lastIndex) {
        frag.appendChild(doc.createTextNode(text.slice(lastIndex, start)));
      }

      const leadLen = getBionicPrefixLength(word);
      const leadEl = doc.createElement('b');
      leadEl.className = 'omni-bionic-lead';
      leadEl.textContent = word.slice(0, leadLen);
      frag.appendChild(leadEl);

      const rest = word.slice(leadLen);
      if (rest.length > 0) {
        frag.appendChild(doc.createTextNode(rest));
      }

      lastIndex = start + word.length;
      match = WORD_REGEX.exec(text);
    }

    if (lastIndex < text.length) {
      frag.appendChild(doc.createTextNode(text.slice(lastIndex)));
    }

    node.parentNode?.replaceChild(frag, node);
  }

  for (const child of Array.from(doc.body.childNodes)) {
    transformNode(child);
  }

  return doc.body.innerHTML;
}
