/**
 * Classifies the request path after parsing, dot-segment resolution and decoding, by whole segments.
 * Only `/api/auth/<something>` is public. A malformed escape, an empty segment (`//`) or an encoded `/`
 * inside a segment never match the exemption, so they fall under default deny.
 */
export function classifyPath(rawUrl: string): { api: boolean, publicApi: boolean } {
  let pathname: string;
  try {
    pathname = new URL(rawUrl, 'http://localhost').pathname;
  }
  catch {
    return { api: true, publicApi: false };
  }
  const segments = pathname.split('/').slice(1);
  const api = segments[0] === 'api';
  if (!api) {
    return { api: false, publicApi: false };
  }
  let decoded: string[];
  try {
    decoded = segments.map(decodeURIComponent);
  }
  catch {
    return { api: true, publicApi: false };
  }
  const publicApi = decoded[1] === 'auth' && decoded.length > 2 && decoded.slice(2).every(s => s !== '' && !s.includes('/') && !s.includes('\\'));
  return { api: true, publicApi };
}
