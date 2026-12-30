import { OMNI_LIMITS } from './constants.js';

const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'igsh',
  'si',
  'ref',
  'ref_src',
  'ref_url',
  's',
  'share_id',
]);

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lower);
}

const X_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  'm.twitter.com',
]);

const X_STATUS_PATH =
  /^\/(?:i\/web|([A-Za-z0-9_]{1,15}))\/status(?:es)?\/(\d{2,20})(?:\/.*)?$/;

export interface XStatusRef {
  id: string;
  canonicalUrl: string;
}

/** Identifies an X/Twitter post URL and returns its canonical, share-param-free form. */
export function parseXStatusUrl(rawUrl: string | URL): XStatusRef | undefined {
  let parsed: URL;
  try {
    parsed = typeof rawUrl === 'string' ? new URL(rawUrl.trim()) : rawUrl;
  } catch {
    return undefined;
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    !X_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    return undefined;
  }
  const match = X_STATUS_PATH.exec(parsed.pathname);
  const id = match?.[2];
  if (!id) return undefined;
  const handle = (match[1] ?? 'i').toLowerCase();
  return { id, canonicalUrl: `https://x.com/${handle}/status/${id}` };
}

/** Hostname with a leading `www.` stripped. Returns null for invalid URLs. */
export function hostnameWithoutWww(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * Cleans a PDF file name or URL path segment into a display title fragment.
 * Does not apply `MAX_TITLE_LENGTH`; callers that persist titles should slice.
 */
export function cleanPdfTitleLabel(label: string): string {
  return label.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
}

export function canonicalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > OMNI_LIMITS.MAX_URL_LENGTH) {
    throw new Error('URL must be non-empty and within the maximum length');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }

  const xStatus = parseXStatusUrl(parsed);
  if (xStatus) return xStatus.canonicalUrl;

  parsed.hash = '';
  parsed.hostname = parsed.hostname.toLowerCase();

  if (
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  ) {
    parsed.port = '';
  }

  const keptParams: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      keptParams.push([key, value]);
    }
  }
  keptParams.sort(([aKey, aVal], [bKey, bVal]) => {
    const keyCmp = aKey.localeCompare(bKey);
    return keyCmp !== 0 ? keyCmp : aVal.localeCompare(bVal);
  });

  parsed.search = '';
  for (const [key, value] of keptParams) {
    parsed.searchParams.append(key, value);
  }

  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  }

  return parsed.toString();
}

export async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
  const hashBytes = new Uint8Array(hashBuffer);
  return Array.from(hashBytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashCanonicalUrl(rawOrCanonicalUrl: string): Promise<{
  canonicalUrl: string;
  urlHash: string;
}> {
  const canonicalUrl = canonicalizeUrl(rawOrCanonicalUrl);
  const urlHash = await sha256Hex(canonicalUrl);
  return { canonicalUrl, urlHash };
}
