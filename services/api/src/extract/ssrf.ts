import dns from 'node:dns/promises';
import net from 'node:net';
import { OMNI_LIMITS } from '@omni/shared';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export class FetchLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetchLimitError';
  }
}

export interface DnsAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddress[]>;

export interface SafeFetchOptions {
  maxRedirects?: number;
  timeoutMs?: number;
  maxBytes?: number;
  dnsLookup?: DnsLookupFn;
  fetchImpl?: typeof fetch;
  userAgent?: string;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: Uint8Array;
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (compatible; OmniReader/1.0; +https://github.com/ajitalapati/omni)';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = value * 256 + num;
  }
  return value >>> 0;
}

function isIpv4InCidr(ipNum: number, baseIp: string, prefixLen: number): boolean {
  const base = parseIpv4ToUint32(baseIp);
  if (base === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipNum & mask) === (base & mask);
}

export function isBlockedIpv4(ip: string): boolean {
  const ipNum = parseIpv4ToUint32(ip);
  if (ipNum === null) return true;

  return (
    isIpv4InCidr(ipNum, '0.0.0.0', 8) ||
    isIpv4InCidr(ipNum, '10.0.0.0', 8) ||
    isIpv4InCidr(ipNum, '100.64.0.0', 10) ||
    isIpv4InCidr(ipNum, '127.0.0.0', 8) ||
    isIpv4InCidr(ipNum, '169.254.0.0', 16) ||
    isIpv4InCidr(ipNum, '172.16.0.0', 12) ||
    isIpv4InCidr(ipNum, '192.0.0.0', 24) ||
    isIpv4InCidr(ipNum, '192.0.2.0', 24) ||
    isIpv4InCidr(ipNum, '192.168.0.0', 16) ||
    isIpv4InCidr(ipNum, '198.18.0.0', 15) ||
    isIpv4InCidr(ipNum, '198.51.100.0', 24) ||
    isIpv4InCidr(ipNum, '203.0.113.0', 24) ||
    isIpv4InCidr(ipNum, '224.0.0.0', 4) ||
    isIpv4InCidr(ipNum, '240.0.0.0', 4)
  );
}

function expandIpv6Groups(rawIp: string): number[] | null {
  const withoutZone = rawIp.split('%')[0]?.toLowerCase() ?? '';
  if (!withoutZone) return null;

  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const ipv4Num = parseIpv4ToUint32(ipv4Part);
    if (ipv4Num === null) return null;
    const hi = ((ipv4Num >>> 16) & 0xffff).toString(16);
    const lo = (ipv4Num & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right =
    halves.length === 2 && halves[1]
      ? halves[1].split(':').filter(Boolean)
      : [];

  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;

  const full =
    halves.length === 2
      ? [...left, ...Array<string>(missing).fill('0'), ...right]
      : left;
  if (full.length !== 8) return null;

  const groups: number[] = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(Number.parseInt(g, 16));
  }
  return groups;
}

function groupsToIpv4(hi: number, lo: number): string {
  return `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
}

export function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6Groups(ip);
  if (!groups) return true;

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    (g7 === 0 || g7 === 1)
  ) {
    return true;
  }

  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    (g5 === 0xffff || g5 === 0)
  ) {
    return isBlockedIpv4(groupsToIpv4(g6, g7));
  }

  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0
  ) {
    return isBlockedIpv4(groupsToIpv4(g6, g7));
  }

  if ((g0 & 0xfe00) === 0xfc00) return true;
  if ((g0 & 0xffc0) === 0xfe80) return true;
  if ((g0 & 0xffc0) === 0xfec0) return true;
  if ((g0 & 0xff00) === 0xff00) return true;
  if (g0 === 0x2001 && g1 === 0x0db8) return true;

  return false;
}

export function isBlockedIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, '');
  const version = net.isIP(cleaned);
  if (version === 4) return isBlockedIpv4(cleaned);
  if (version === 6) return isBlockedIpv6(cleaned);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  return (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  );
}

async function defaultDnsLookup(hostname: string): Promise<DnsAddress[]> {
  return await dns.lookup(hostname, { all: true, verbatim: true });
}

export async function assertSafeUrl(
  rawUrl: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(`Blocked URL scheme: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('URLs with embedded credentials are not allowed');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!host || isBlockedHostname(host)) {
    throw new SsrfBlockedError(`Blocked hostname: ${parsed.hostname}`);
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4 || ipVersion === 6) {
    if (isBlockedIp(host)) {
      throw new SsrfBlockedError(`Blocked IP address: ${host}`);
    }
    return parsed;
  }

  let addresses: DnsAddress[];
  try {
    addresses = await dnsLookup(host);
  } catch (err) {
    throw new SsrfBlockedError(
      `DNS lookup failed for ${host}: ${err instanceof Error ? err.message : 'unknown error'}`,
    );
  }

  if (addresses.length === 0) {
    throw new SsrfBlockedError(`No DNS records resolved for ${host}`);
  }

  for (const record of addresses) {
    if (isBlockedIp(record.address)) {
      throw new SsrfBlockedError(
        `Hostname ${host} resolved to blocked IP ${record.address}`,
      );
    }
  }

  return parsed;
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredLen = response.headers.get('content-length');
  if (declaredLen !== null) {
    const parsedLen = Number(declaredLen);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw new FetchLimitError(
        `Response size ${parsedLen} exceeds limit of ${maxBytes} bytes`,
      );
    }
  }

  if (!response.body) {
    return new Uint8Array();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new FetchLimitError(
          `Response body exceeded limit of ${maxBytes} bytes`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function safeFetchUrl(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxBytes = options.maxBytes ?? OMNI_LIMITS.MAX_ARTICLE_FETCH_BYTES;
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const fetchImpl = options.fetchImpl ?? fetch;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validated = await assertSafeUrl(currentUrl, dnsLookup);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(validated.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': userAgent,
          accept:
            'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      if (!location) {
        throw new FetchLimitError(
          `Redirect response (${response.status}) missing Location header`,
        );
      }
      if (hop === maxRedirects) {
        throw new FetchLimitError(`Exceeded maximum redirects (${maxRedirects})`);
      }
      await response.body?.cancel();
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    const body = await readBodyWithLimit(response, maxBytes);
    return {
      finalUrl: validated.toString(),
      status: response.status,
      contentType: response.headers.get('content-type') ?? '',
      body,
    };
  }

  throw new FetchLimitError(`Exceeded maximum redirects (${maxRedirects})`);
}
