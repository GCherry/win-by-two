/**
 * SSRF guard for configurable LLM base URLs (Ollama and OpenAI-compatible).
 *
 * Policy:
 * - Only http: and https: protocols are allowed.
 * - Embedded credentials (user:pass@) are always rejected.
 * - Link-local / cloud metadata addresses (169.254.0.0/16, fe80::/10) are always rejected.
 * - https: is allowed for remote and local hosts (excluding metadata / credentials).
 * - http: is allowed for loopback hosts (localhost, 127.0.0.1, [::1], ::1).
 * - http: for private RFC1918 IPv4, IPv6 ULA (fc00::/7), and mDNS .local hostnames is
 *   allowed ONLY when WB2_ALLOW_LAN_LLM_URLS=1 (or true).
 * - Public non-TLS http: is always rejected.
 */

export class UnsafeLlmUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeLlmUrlError';
  }
}

export interface AssertSafeLlmBaseUrlOptions {
  label: string;
  allowLanHttp?: boolean;
}

function unbracketIpv6(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isLoopbackHostname(rawHostname: string): boolean {
  const lower = rawHostname.toLowerCase();
  const bare = unbracketIpv6(lower);
  if (lower === 'localhost' || bare === '::1') {
    return true;
  }
  const ipv4 = parseIpv4Octets(bare);
  if (ipv4) {
    return ipv4[0] === 127;
  }
  return false;
}

function isMetadataOrLinkLocal(rawHostname: string): boolean {
  const bare = unbracketIpv6(rawHostname.toLowerCase());
  const ipv4 = parseIpv4Octets(bare);
  if (ipv4) {
    // 169.254.0.0/16 cloud metadata / link-local, or 0.0.0.0/8 unspecified
    if (ipv4[0] === 169 && ipv4[1] === 254) {
      return true;
    }
    if (ipv4[0] === 0) {
      return true;
    }
  }
  if (bare === '::') {
    return true;
  }
  // IPv4-mapped IPv6 forms (e.g., ::ffff:169.254.169.254, ::ffff:a9fe:a9fe, or ::ffff:0:0)
  if (bare.startsWith('::ffff:')) {
    const mapped = bare.slice(7);
    const mappedV4 = parseIpv4Octets(mapped);
    if (mappedV4 && ((mappedV4[0] === 169 && mappedV4[1] === 254) || mappedV4[0] === 0)) {
      return true;
    }
    if (mapped.startsWith('a9fe:') || mapped.startsWith('0:')) {
      return true;
    }
  }
  // IPv6 link-local fe80::/10
  if (/^fe[89ab][0-9a-f]?:/i.test(bare)) {
    return true;
  }
  return bare === 'metadata.google.internal';
}

function isPrivateLanHostname(rawHostname: string): boolean {
  const lower = rawHostname.toLowerCase();
  const bare = unbracketIpv6(lower);
  const ipv4 = parseIpv4Octets(bare);
  if (ipv4) {
    if (ipv4[0] === 10) return true;
    if (ipv4[0] === 172 && ipv4[1] >= 16 && ipv4[1] <= 31) return true;
    if (ipv4[0] === 192 && ipv4[1] === 168) return true;
    return false;
  }
  // IPv6 Unique Local Address (fc00::/7)
  if (/^f[cd][0-9a-f]{0,2}:/i.test(bare)) {
    return true;
  }
  // mDNS .local hostnames
  if (lower.endsWith('.local') && lower.length > 6) {
    return true;
  }
  return false;
}

export function assertSafeLlmBaseUrl(
  rawUrl: string,
  options: AssertSafeLlmBaseUrlOptions,
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new UnsafeLlmUrlError(`${options.label} URL must not be empty`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsafeLlmUrlError(`Invalid ${options.label} URL`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeLlmUrlError(`${options.label} URL must use http:// or https://`);
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeLlmUrlError(`${options.label} URL must not contain embedded credentials`);
  }

  if (isMetadataOrLinkLocal(parsed.hostname)) {
    throw new UnsafeLlmUrlError(`${options.label} URL cannot target link-local or metadata hosts`);
  }

  if (parsed.protocol === 'http:') {
    const loopback = isLoopbackHostname(parsed.hostname);
    if (!loopback) {
      if (isPrivateLanHostname(parsed.hostname)) {
        if (!options.allowLanHttp) {
          throw new UnsafeLlmUrlError(
            `${options.label} private LAN HTTP URLs require WB2_ALLOW_LAN_LLM_URLS=1 in .env`,
          );
        }
      } else {
        throw new UnsafeLlmUrlError(
          `${options.label} URL must use HTTPS (plain HTTP is allowed only for loopback hosts)`,
        );
      }
    }
  }

  // Strip trailing slashes and disallow query/hash fragments in base URLs
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/+$/, '');
}
