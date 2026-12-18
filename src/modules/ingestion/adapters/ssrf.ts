/**
 * Validación defensiva SSRF para URLs salientes en adaptadores de ingesta.
 * Permite únicamente `http:` / `https:` hacia hosts públicos, bloqueando
 * loopback, rangos privados RFC 1918, link-local (metadatos cloud 169.254.169.254),
 * CGNAT y equivalentes IPv6 salvo opt-in explícito para tests (`allowPrivateHostsForTest`).
 */

export interface OutboundUrlValidationResult {
  readonly valid: boolean;
  readonly reason?: string;
}

function isPrivateOrLocalIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => {
    if (!/^\d{1,3}$/.test(p)) return Number.NaN;
    return Number.parseInt(p, 10);
  });
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }

  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  return false;
}

function isPrivateOrLocalIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host.includes(":")) return false;
  if (host === "::1" || host === "::" || host === "0:0:0:0:0:0:0:1") {
    return true;
  }
  // Unique local fc00::/7 (fc.. / fd..) y link-local fe80::/10 (fe8.. / fe9.. / fea.. / feb..)
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(host)) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return true;

  // IPv4-mapped IPv6 (ej. ::ffff:127.0.0.1 o ::ffff:7f00:1)
  if (host.startsWith("::ffff:")) {
    const suffix = host.slice("::ffff:".length);
    if (isPrivateOrLocalIpv4(suffix)) return true;
    const hexMatch = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16);
      const lo = Number.parseInt(hexMatch[2], 16);
      const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      if (isPrivateOrLocalIpv4(ipv4)) return true;
    }
  }
  return false;
}

function isBlockedHostname(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) return true;

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }

  // Bloquear IP entera pura o hexadecimal (ej. http://2130706433 o http://0x7f000001)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }

  if (isPrivateOrLocalIpv4(host)) return true;
  if (isPrivateOrLocalIpv6(host)) return true;

  return false;
}

/**
 * Valida una URL saliente contra riesgos básicos de SSRF.
 */
export function validateOutboundUrl(
  rawUrl: string,
  options?: { readonly allowPrivateHostsForTest?: boolean }
): OutboundUrlValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "La URL no tiene un formato válido." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      valid: false,
      reason: `Protocolo no permitido ('${parsed.protocol}'). Solo se admite http: o https:.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: "No se permiten credenciales embebidas en la URL.",
    };
  }

  if (!options?.allowPrivateHostsForTest && isBlockedHostname(parsed.hostname)) {
    return {
      valid: false,
      reason: `Host bloqueado por protección SSRF ('${parsed.hostname}' pertenece a red local o privada).`,
    };
  }

  return { valid: true };
}
