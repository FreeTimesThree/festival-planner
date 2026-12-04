import { isIP } from 'node:net';
import { getHeader } from 'h3';
import type { H3Event } from 'h3';

export const UNKNOWN_IP = 'unknown';

/** Last entry of `X-Forwarded-For` (what the single trusted proxy saw), trimmed; undefined when the header is missing. */
export function lastForwardedEntry(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }
  return header.split(',').at(-1)?.trim();
}

/**
 * Client address for per-IP limits. With `trustProxy` the last `X-Forwarded-For` entry, else the socket address.
 * Anything that is not an IP gives `'unknown'` (the shared `invalid` bucket of `ipLimiterKey`). Never stored or logged.
 */
export function clientIp(event: H3Event, trustProxy: boolean): string {
  const raw = trustProxy
    ? lastForwardedEntry(getHeader(event, 'x-forwarded-for'))
    : event.node.req.socket?.remoteAddress;
  return raw && isIP(raw) ? raw : UNKNOWN_IP;
}

// --- Proxy misconfiguration warning ----------------------------------------------------------------
// The per-IP limits are useless (every client looks the same) or lock everyone out when the client IP is
// wrong. This detector looks at the first requests only and logs one fixed text. It sees only the kind
// of address and header situation per request and keeps two counters; it never stores or logs an address.
// TO VERIFY IN THE UBERSPACE SPIKE: what Uberspace's proxy really sends (header name, number of hops,
// IPv6 form of the address); the heuristics below and `lastForwardedEntry` rest on the assumption of
// one proxy that appends the client address to `X-Forwarded-For`.

/** Number of requests observed before the decision. */
export const WINDOW_SIZE = 50;
/** Share of the window that counts as a clear majority. */
export const MAJORITY_THRESHOLD = 0.8;

export const WARNING_BEHIND_PROXY
  = 'TRUST_PROXY=false, but most requests come from a loopback or private address: the app probably sits behind a reverse proxy and all clients share one IP. Check TRUST_PROXY.';
export const WARNING_NO_FORWARDED
  = 'TRUST_PROXY=true, but most requests have no valid X-Forwarded-For header: the proxy may not set it or the app may be reached directly. Check TRUST_PROXY.';

const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/** Loopback, RFC 1918, `::1`, `fc00::/7` (IPv4-mapped IPv6 judged by its IPv4 part). */
export function isLoopbackOrPrivate(ip: string | undefined): boolean {
  if (!ip) {
    return false;
  }
  const kind = isIP(ip);
  if (kind === 6) {
    const mapped = MAPPED_V4.exec(ip);
    if (mapped) {
      return isLoopbackOrPrivate(mapped[1]);
    }
    const lower = ip.toLowerCase();
    return /^(0{1,4}:){7}0{0,3}1$/.test(lower) || lower === '::1' || /^f[cd][0-9a-f]{2}:/.test(lower);
  }
  if (kind !== 4) {
    return false;
  }
  const [a = 0, b = 0] = ip.split('.').map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export interface ProxyWarningDetector {
  observe(sample: { socketAddress?: string, forwardedFor?: string }): void
}

export function createProxyWarningDetector(options: {
  trustProxy: boolean
  log: (message: string) => void
  windowSize?: number
  threshold?: number
}): ProxyWarningDetector {
  const windowSize = options.windowSize ?? WINDOW_SIZE;
  const threshold = options.threshold ?? MAJORITY_THRESHOLD;
  let seen = 0;
  let suspicious = 0;
  let done = false;
  return {
    observe({ socketAddress, forwardedFor }) {
      if (done) {
        return;
      }
      seen++;
      const entry = lastForwardedEntry(forwardedFor);
      const bad = options.trustProxy ? !(entry && isIP(entry)) : isLoopbackOrPrivate(socketAddress);
      if (bad) {
        suspicious++;
      }
      if (seen < windowSize) {
        return;
      }
      done = true;
      if (suspicious / seen >= threshold) {
        options.log(options.trustProxy ? WARNING_NO_FORWARDED : WARNING_BEHIND_PROXY);
      }
    },
  };
}

/** Feeds one request to the detector; only the socket address and the raw header go in, nothing is kept. */
export function observeProxySetup(detector: ProxyWarningDetector | null, event: H3Event): void {
  detector?.observe({ socketAddress: event.node.req.socket?.remoteAddress, forwardedFor: getHeader(event, 'x-forwarded-for') });
}
