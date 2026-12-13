import dns from 'dns';
import net from 'net';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';

/**
 * Checks whether an IPv4 or IPv6 address (including IPv4-mapped IPv6 like ::ffff:127.0.0.1)
 * belongs to a non-unicast / private / reserved / loopback / link-local / metadata range.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (!net.isIP(cleaned)) return true;
  try {
    let parsed = ipaddr.parse(cleaned);
    if (parsed.kind() === 'ipv6') {
      const v6 = parsed as ipaddr.IPv6;
      if (v6.isIPv4MappedAddress()) {
        parsed = v6.toIPv4Address();
      } else {
        // Block NAT64 (64:ff9b::/96), Teredo, 6to4, ULA, link-local, loopback, etc.
        const range = v6.range();
        if (range !== 'unicast') return true;
        // Extra guard for 64:ff9b::/96 (well-known NAT64 prefix)
        if (v6.parts[0] === 0x0064 && v6.parts[1] === 0xff9b) return true;
        return false;
      }
    }
    const v4 = parsed as ipaddr.IPv4;
    const range = v4.range();
    // Only allow public 'unicast' IPv4 addresses
    return range !== 'unicast';
  } catch {
    return true;
  }
}

/**
 * Validates that a URL is HTTPS and resolves exclusively to public unicast IPs,
 * returning a pinned undici Dispatcher that enforces the same IP check at TCP connect time
 * (eliminating DNS rebinding TOCTOU).
 */
export async function assertSafePublicUrl(urlStr: string): Promise<{ url: URL; dispatcher: Agent }> {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') {
    throw new Error('HTTPS required');
  }

  // Reject raw IP literals that are private/reserved immediately
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost) && isPrivateOrReservedIp(bareHost)) {
    throw new Error('Blocked private network target');
  }

  const records = await dns.promises.lookup(bareHost, { all: true });
  if (!records || records.length === 0) {
    throw new Error('DNS resolution failed');
  }
  for (const r of records) {
    if (isPrivateOrReservedIp(r.address)) {
      throw new Error('Blocked private network target');
    }
  }

  const dispatcher = new Agent({
    connect: {
      lookup(hostname, options, callback) {
        dns.lookup(hostname, options, (err, address, family) => {
          if (err) return callback(err, '', 4);
          if (Array.isArray(address)) {
            for (const entry of address) {
              if (isPrivateOrReservedIp(entry.address)) {
                return callback(new Error('Blocked private network target (connect-time)'), '', 4);
              }
            }
          } else if (typeof address === 'string' && isPrivateOrReservedIp(address)) {
            return callback(new Error('Blocked private network target (connect-time)'), '', 4);
          }
          return callback(null, address, family);
        });
      },
    },
  });

  return { url: parsed, dispatcher };
}
