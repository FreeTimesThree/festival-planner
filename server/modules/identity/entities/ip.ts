import { isIP } from 'node:net';

const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/** Expands an IPv6 address (with `::`, optional embedded IPv4 tail) to eight 16-bit groups. */
function ipv6Groups(ip: string): number[] {
  let text = ip.toLowerCase();
  const zone = text.indexOf('%');
  if (zone >= 0) {
    text = text.slice(0, zone);
  }
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    text = text.slice(0, tail.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const [head = '', rest] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = rest ? rest.split(':') : [];
  const fill = text.includes('::') ? new Array<string>(8 - left.length - right.length).fill('0') : [];
  return [...left, ...fill, ...right].map(g => Number.parseInt(g, 16));
}

/**
 * Key for per-IP limits: IPv4 as is, IPv4-mapped IPv6 as IPv4, other IPv6 reduced to its /64 prefix
 * (one subscriber usually owns a whole /64), anything that is not an IP gives the shared key `invalid`.
 */
export function ipLimiterKey(ip: string): string {
  const kind = isIP(ip);
  if (kind === 4) {
    return ip;
  }
  if (kind === 6) {
    const mapped = MAPPED_V4.exec(ip);
    if (mapped && isIP(mapped[1]!) === 4) {
      return mapped[1]!;
    }
    const groups = ipv6Groups(ip);
    // ::ffff:a.b.c.d written in hex groups (::ffff:102:304) is mapped as well
    if (groups.slice(0, 5).every(g => g === 0) && groups[5] === 0xffff) {
      return `${groups[6]! >> 8}.${groups[6]! & 255}.${groups[7]! >> 8}.${groups[7]! & 255}`;
    }
    return `${groups.slice(0, 4).map(g => g.toString(16)).join(':')}::/64`;
  }
  return 'invalid';
}
