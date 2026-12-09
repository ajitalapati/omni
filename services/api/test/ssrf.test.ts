import { describe, expect, it } from 'vitest';
import {
  FetchLimitError,
  SsrfBlockedError,
  assertSafeUrl,
  isBlockedIpAddress,
  safeFetchUrl,
} from '../src/extract/ssrf.js';

describe('SSRF IP validation', () => {
  it('blocks private, loopback, link-local, metadata, and reserved IPv4 ranges', () => {
    const blocked = [
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be blocked`).toBe(true);
    }
  });

  it('blocks loopback, link-local, unique-local, and IPv4-mapped IPv6 addresses', () => {
    const blocked = [
      '::1',
      '::',
      'fe80::1',
      'fc00::1',
      'fd12:3456:789a::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.1',
      'ff02::1',
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be blocked`).toBe(true);
    }
  });

  it('allows public IPv4 and IPv6 addresses', () => {
    const allowed = ['93.184.216.34', '1.1.1.1', '8.8.8.8', '2606:2800:220:1::'];
    for (const ip of allowed) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be allowed`).toBe(
        false,
      );
    }
  });

  it('rejects non-http(s) schemes, localhost, credentials, and DNS resolving to private IPs', async () => {
    await expect(assertSafeUrl('file:///etc/passwd')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(assertSafeUrl('gopher://example.com')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(
      assertSafeUrl('http://169.254.169.254/latest/meta-data'),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeUrl('http://localhost:8080/admin')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(
      assertSafeUrl('https://user:pass@example.com/secret'),
    ).rejects.toThrow(SsrfBlockedError);

    const evilDns = async () => [{ address: '10.0.0.5', family: 4 }];
    await expect(
      assertSafeUrl('https://rebind.example.com', evilDns),
    ).rejects.toThrow(SsrfBlockedError);
  });
});

describe('safeFetchUrl', () => {
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

  it('blocks redirects to private metadata IPs', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });

    await expect(
      safeFetchUrl('https://example.com/start', {
        dnsLookup: publicDns,
        fetchImpl,
      }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('enforces max redirects', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const u = new URL(String(input));
      const next = Number(u.searchParams.get('n') ?? '0') + 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://example.com/hop?n=${next}` },
      });
    };

    await expect(
      safeFetchUrl('https://example.com/hop?n=0', {
        dnsLookup: publicDns,
        fetchImpl,
        maxRedirects: 2,
      }),
    ).rejects.toThrow(FetchLimitError);
  });

  it('enforces max response byte size', async () => {
    const bigPayload = new Uint8Array(2048).fill(65);
    const fetchImpl: typeof fetch = async () =>
      new Response(bigPayload, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });

    await expect(
      safeFetchUrl('https://example.com/big', {
        dnsLookup: publicDns,
        fetchImpl,
        maxBytes: 1024,
      }),
    ).rejects.toThrow(FetchLimitError);
  });

  it('follows valid public redirects and returns body + final URL', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(null, {
          status: 301,
          headers: { location: '/final-article' },
        });
      }
      return new Response('<html><body>Hello</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    };

    const res = await safeFetchUrl('https://example.com/old', {
      dnsLookup: publicDns,
      fetchImpl,
    });

    expect(res.status).toBe(200);
    expect(res.finalUrl).toBe('https://example.com/final-article');
    expect(new TextDecoder().decode(res.body)).toContain('Hello');
  });
});
