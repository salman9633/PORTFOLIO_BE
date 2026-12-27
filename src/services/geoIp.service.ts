import geoip from "geoip-lite";
import { isIP } from "node:net";

/** Resolve Express's trusted client address locally. Missing GeoIP data must never block a visit. */
export function locateClient(address: string | undefined) {
  const raw = address ?? "";
  const mapped = raw.replace(/^::ffff:/i, "");
  const ipAddress = isIP(mapped) === 4 ? mapped : raw;
  if (!isIP(ipAddress)) return { ipAddress: null, location: null };
  try {
    const match = geoip.lookup(ipAddress);
    if (match?.country) {
      return {
        ipAddress,
        location: {
          country: match.country,
          region: match.region || null,
          city: match.city || null,
          timeZone: match.timezone || null,
        },
      };
    }
  } catch {
    console.warn("GeoIP lookup unavailable");
  }
  return { ipAddress, location: null };
}
