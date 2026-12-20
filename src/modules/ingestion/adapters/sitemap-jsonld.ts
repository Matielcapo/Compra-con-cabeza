import { gunzipSync } from "node:zlib";

import type {
  DataOrigin,
  VerificationStatus,
} from "@/modules/db/schema/enums";
import type {
  ConfigValidationResult,
  ConnectorAdapter,
  ConnectorMetadata,
  IngestionBatch,
  IngestionContext,
  RawListingRecord,
  RawMerchantRecord,
  SourceConfig,
} from "@/modules/ingestion/contracts";

import {
  type FetchLike,
  isPlainObject,
  isValidOrigin,
  isValidVerification,
} from "./helpers";
import { SchemaOrgJsonLdAdapter } from "./schema-org-jsonld";
import { validateOutboundUrl } from "./ssrf";

export interface SitemapJsonLdConfig extends SourceConfig {
  /** URL del sitemap principal (`sitemap.xml`, `sitemap_index.xml` o `sitemap.xml.gz`). */
  readonly sitemapUrl: string;
  /** Procedencia obligatoria (`'real'` | `'prueba'`). */
  readonly origen: DataOrigin;
  /** Estado de verificación por defecto (`'verificado'` | `'no_verificado'` | `'desactualizado'`). */
  readonly defaultVerificacion: VerificationStatus;
  /** Patrones regex (strings) para incluir URLs de producto (ej. `["/productos/", "/producto/", "/p$"]`). */
  readonly includePatterns?: readonly string[];
  /** Patrones regex (strings) para excluir URLs (ej. `["/categoria/", "/contacto"]`). */
  readonly excludePatterns?: readonly string[];
  /** Patrones regex opcionales para filtrar sub-sitemaps en un `sitemapindex` (ej. `["product"]`). */
  readonly subSitemapIncludePatterns?: readonly string[];
  /** Máximo de URLs de producto a consultar por corrida (default: 50, máx: 250). */
  readonly maxUrlsPerRun?: number;
  /** Máximo de sub-sitemaps a descargar cuando la raíz es un `sitemapindex` (default: 3). */
  readonly maxSubSitemaps?: number;
  /** Pausa cortés entre páginas en ms (default: 700). */
  readonly delayMs?: number;
  /** Timeout por request HTTP en ms (default: 12000). */
  readonly timeoutMs?: number;
  /** Consultar y respetar `robots.txt` del host antes de pedir páginas de producto (default: true). */
  readonly respectRobotsTxt?: boolean;
  /** User-Agent transparente del comparador. */
  readonly userAgent?: string;
  /** Corte temprano si ocurren N errores 5xx o de red consecutivos (default: 3). */
  readonly maxConsecutiveErrors?: number;
  /** Datos fallback del comercio si el JSON-LD no declara `Organization`/`seller`. */
  readonly merchantFallbackName?: string;
  readonly merchantFallbackExternalRef?: string;
  readonly merchantFallbackTypeHint?: string;
  /**
   * URLs ya conocidas como `no_disponible` en DB (inyectadas en memoria por `IngestionRunner`).
   * Se depriorizan para no consumir todo `maxUrlsPerRun` en agotados viejos, reservando
   * como máximo `outOfStockRecheckRatio` (default 20%) para re-verificación periódica.
   */
  readonly knownOutOfStockUrls?: readonly string[];
  readonly outOfStockRecheckRatio?: number;
  /**
   * URLs ya persistidas en DB para esta fuente (inyectadas en memoria por `IngestionRunner`).
   * Permite distinguir si una página `no_disponible` ya existía (se actualiza para trazabilidad)
   * o si es nueva (se descarta cuando `skipNewOutOfStock` es `true` para no gastar cupo ni disco).
   */
  readonly knownTrackedUrls?: readonly string[];
  readonly skipNewOutOfStock?: boolean;
}

export interface RobotsRuleEntry {
  readonly directive: "allow" | "disallow";
  readonly pattern: string;
}

export interface ParsedRobotsTxt {
  readonly rules: readonly RobotsRuleEntry[];
  readonly crawlDelayMs: number | null;
}

export interface ParsedSitemap {
  readonly kind: "urlset" | "sitemapindex" | "unknown";
  readonly locs: readonly string[];
}

const DEFAULT_USER_AGENT =
  "ComparadorPreciosAR/1.0 (+https://comparador-precios-ar-seven.vercel.app)";
const DEFAULT_MAX_URLS_PER_RUN = 50;
const HARD_MAX_URLS_PER_RUN = 250;
const DEFAULT_MAX_SUB_SITEMAPS = 3;
const DEFAULT_DELAY_MS = 700;
const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 3;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .trim();
}

/**
 * Descomprime un buffer `.gz` (por extensión, `Content-Type` o magic bytes `0x1f 0x8b`).
 */
export function maybeGunzipBuffer(
  buf: Buffer,
  url: string,
  contentType?: string | null
): string {
  const isGzipMagic = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  const looksGzip =
    isGzipMagic ||
    /\.gz(?:$|\?)/i.test(url) ||
    (typeof contentType === "string" && /gzip/i.test(contentType));

  if (looksGzip && isGzipMagic) {
    return gunzipSync(buf).toString("utf8");
  }
  return buf.toString("utf8");
}

/**
 * Parsea `sitemap.xml` (`<urlset>`) o `sitemap_index.xml` (`<sitemapindex>`).
 */
export function parseSitemapXml(xmlText: string): ParsedSitemap {
  const clean = xmlText.replace(/^\uFEFF/, "");
  const isIndex = /<sitemapindex\b/i.test(clean);
  const isUrlset = /<urlset\b/i.test(clean);

  const locs: string[] = [];
  const locRegex = /<loc\b[^>]*>([\s\S]*?)<\/loc>/gi;
  let match: RegExpExecArray | null = locRegex.exec(clean);
  while (match !== null) {
    const raw = match[1]
      .replace(/^\s*<!\[CDATA\[/, "")
      .replace(/\]\]>\s*$/, "")
      .trim();
    const decoded = decodeXmlEntities(raw);
    if (decoded.length > 0) {
      locs.push(decoded);
    }
    match = locRegex.exec(clean);
  }

  return {
    kind: isIndex ? "sitemapindex" : isUrlset ? "urlset" : "unknown",
    locs,
  };
}

/**
 * Parsea `robots.txt` aplicando precedencia del grupo específico del User-Agent
 * (si existe) o del grupo comodín `User-agent: *` (RFC 9309).
 */
export function parseRobotsTxt(
  text: string,
  userAgent = DEFAULT_USER_AGENT
): ParsedRobotsTxt {
  const uaToken = userAgent.split(/[\s/]/)[0]?.toLowerCase() || "*";
  const lines = text.split(/\r?\n/);

  interface Group {
    agents: string[];
    rules: RobotsRuleEntry[];
    crawlDelayMs: number | null;
  }

  const groups: Group[] = [];
  let current: Group | null = null;
  let sawRuleInCurrent = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (key === "user-agent") {
      if (!current || sawRuleInCurrent) {
        current = { agents: [], rules: [], crawlDelayMs: null };
        groups.push(current);
        sawRuleInCurrent = false;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }

    if (!current) continue;

    if (key === "disallow" || key === "allow") {
      sawRuleInCurrent = true;
      if (value.length > 0) {
        current.rules.push({ directive: key, pattern: value });
      }
    } else if (key === "crawl-delay") {
      sawRuleInCurrent = true;
      const secs = Number(value);
      if (Number.isFinite(secs) && secs > 0) {
        current.crawlDelayMs = Math.min(Math.round(secs * 1000), 15_000);
      }
    }
  }

  const specificGroups = groups.filter((g) =>
    g.agents.some((a) => a !== "*" && uaToken.includes(a))
  );
  const wildcardGroups = groups.filter((g) => g.agents.includes("*"));
  const chosen = specificGroups.length > 0 ? specificGroups : wildcardGroups;

  const rules: RobotsRuleEntry[] = [];
  let crawlDelayMs: number | null = null;

  for (const g of chosen) {
    rules.push(...g.rules);
    if (g.crawlDelayMs !== null) {
      crawlDelayMs =
        crawlDelayMs === null
          ? g.crawlDelayMs
          : Math.max(crawlDelayMs, g.crawlDelayMs);
    }
  }

  return { rules, crawlDelayMs };
}

function robotsPatternToRegex(pattern: string): RegExp {
  const hasEndAnchor = pattern.endsWith("$");
  const core = hasEndAnchor ? pattern.slice(0, -1) : pattern;
  const escaped = core
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}${hasEndAnchor ? "$" : ""}`);
}

/**
 * Evalúa si una ruta (`pathname + search`) está permitida por las reglas de `robots.txt`
 * usando la regla de mayor longitud coincidente (con `Allow` ganando en empate).
 */
export function isPathAllowedByRobots(
  pathAndQuery: string,
  parsed: ParsedRobotsTxt
): boolean {
  let bestLen = -1;
  let bestAllowed = true;

  for (const rule of parsed.rules) {
    const regex = robotsPatternToRegex(rule.pattern);
    if (!regex.test(pathAndQuery)) continue;

    const matchLen = rule.pattern.length;
    if (
      matchLen > bestLen ||
      (matchLen === bestLen && rule.directive === "allow")
    ) {
      bestLen = matchLen;
      bestAllowed = rule.directive === "allow";
    }
  }

  return bestAllowed;
}

function compileRegexList(patterns?: readonly string[]): RegExp[] {
  if (!patterns || patterns.length === 0) return [];
  const compiled: RegExp[] = [];
  for (const raw of patterns) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    compiled.push(new RegExp(trimmed, "i"));
  }
  return compiled;
}

/**
 * Prioriza URLs nuevas o activas por sobre URLs ya conocidas como `no_disponible`,
 * reservando como máximo una cuota minoritaria (`outOfStockRecheckRatio`, default 20%)
 * para re-verificar periódicamente productos agotados sin desperdiciar `maxUrlsPerRun`.
 */
export function prioritizeSitemapUrls(
  urls: readonly string[],
  options: {
    readonly knownOutOfStockUrls?: readonly string[];
    readonly maxUrls: number;
    readonly outOfStockRecheckRatio?: number;
  }
): { readonly selected: string[]; readonly deferredOutOfStock: number } {
  const maxUrls = Math.max(1, options.maxUrls);
  const knownOos = new Set(
    (options.knownOutOfStockUrls ?? []).map((u) => u.trim()).filter(Boolean)
  );
  if (knownOos.size === 0) {
    return { selected: urls.slice(0, maxUrls), deferredOutOfStock: 0 };
  }

  const ratio = Math.min(Math.max(options.outOfStockRecheckRatio ?? 0.2, 0), 1);
  const freshOrActive: string[] = [];
  const oldOos: string[] = [];

  for (const url of urls) {
    if (knownOos.has(url)) {
      oldOos.push(url);
    } else {
      freshOrActive.push(url);
    }
  }

  const maxOosRecheck = Math.floor(maxUrls * ratio);
  const oosToCheck = oldOos.slice(0, maxOosRecheck);
  const freshBudget = maxUrls - oosToCheck.length;
  const freshSelected = freshOrActive.slice(0, freshBudget);

  // Si sobran lugares porque no había suficientes URLs nuevas, completar con agotadas restantes
  const remainingSlots = maxUrls - freshSelected.length - oosToCheck.length;
  const extraOos =
    remainingSlots > 0
      ? oldOos.slice(oosToCheck.length, oosToCheck.length + remainingSlots)
      : [];

  const selected = [...freshSelected, ...oosToCheck, ...extraOos];
  const deferredOutOfStock = Math.max(
    0,
    oldOos.length - (oosToCheck.length + extraOos.length)
  );
  return { selected, deferredOutOfStock };
}

/**
 * Filtra y acota URLs de producto descubiertas en un sitemap aplicando
 * `includePatterns`, `excludePatterns`, validación SSRF, `robots.txt` y priorización
 * frente a URLs ya conocidas como `no_disponible`.
 */
export function filterProductUrls(
  urls: readonly string[],
  options: {
    readonly includePatterns?: readonly string[];
    readonly excludePatterns?: readonly string[];
    readonly robots?: ParsedRobotsTxt | null;
    readonly maxUrls?: number;
    readonly knownOutOfStockUrls?: readonly string[];
    readonly outOfStockRecheckRatio?: number;
  }
): { readonly allowed: string[]; readonly skippedByRobots: number; readonly deferredOutOfStock: number } {
  const includeRegexes = compileRegexList(options.includePatterns);
  const excludeRegexes = compileRegexList(options.excludePatterns);
  const maxUrls = Math.min(
    Math.max(1, options.maxUrls ?? DEFAULT_MAX_URLS_PER_RUN),
    HARD_MAX_URLS_PER_RUN
  );
  const hasKnownOos = (options.knownOutOfStockUrls?.length ?? 0) > 0;
  // Si conocemos URLs agotadas, recolectamos un pool más amplio antes de priorizar para no llenar el cupo con agotadas
  const collectLimit = hasKnownOos
    ? Math.max(maxUrls * 4, maxUrls + (options.knownOutOfStockUrls?.length ?? 0))
    : maxUrls;

  const eligible: string[] = [];
  const seen = new Set<string>();
  let skippedByRobots = 0;

  for (const rawUrl of urls) {
    if (eligible.length >= collectLimit) break;
    const trimmed = rawUrl.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);

    const ssrf = validateOutboundUrl(trimmed);
    if (!ssrf.valid) continue;

    if (
      includeRegexes.length > 0 &&
      !includeRegexes.some((rx) => rx.test(trimmed))
    ) {
      continue;
    }
    if (excludeRegexes.some((rx) => rx.test(trimmed))) {
      continue;
    }

    if (options.robots) {
      const parsedUrl = new URL(trimmed);
      const pathAndQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
      if (!isPathAllowedByRobots(pathAndQuery, options.robots)) {
        skippedByRobots += 1;
        continue;
      }
    }

    eligible.push(trimmed);
  }

  const { selected, deferredOutOfStock } = prioritizeSitemapUrls(eligible, {
    knownOutOfStockUrls: options.knownOutOfStockUrls,
    maxUrls,
    outOfStockRecheckRatio: options.outOfStockRecheckRatio,
  });

  return { allowed: selected, skippedByRobots, deferredOutOfStock };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Adaptador enchufable `sitemap-jsonld`:
 * Descubre páginas de producto vía `sitemap.xml` / `sitemap_index.xml` / `.xml.gz`,
 * verifica `robots.txt`, respeta pausas corteses y delega la extracción Schema.org JSON-LD
 * a `SchemaOrgJsonLdAdapter`.
 */
export class SitemapJsonLdAdapter
  implements ConnectorAdapter<SitemapJsonLdConfig>
{
  public readonly metadata: ConnectorMetadata = {
    key: "sitemap-jsonld",
    name: "Adaptador Sitemap XML + Schema.org JSON-LD",
    version: "1.0.0",
    protocol: "sitemap_jsonld",
    description:
      "Descubre URLs de producto desde sitemap.xml / sitemap_index.xml / .xml.gz respetando robots.txt, pausas corteses y protección SSRF, y extrae ofertas Schema.org JSON-LD.",
  };

  private readonly fetchFn: FetchLike;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly jsonLdAdapter: SchemaOrgJsonLdAdapter;

  constructor(deps?: {
    readonly fetchFn?: FetchLike;
    readonly sleepFn?: (ms: number) => Promise<void>;
  }) {
    this.fetchFn = deps?.fetchFn ?? fetch;
    this.sleepFn = deps?.sleepFn ?? sleep;
    this.jsonLdAdapter = new SchemaOrgJsonLdAdapter({ fetchFn: this.fetchFn });
  }

  public validateConfig(config: unknown): ConfigValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(config)) {
      return { valid: false, errors: ["config debe ser un objeto JSON."] };
    }

    if (
      typeof config.sitemapUrl !== "string" ||
      config.sitemapUrl.trim().length === 0
    ) {
      errors.push("sitemapUrl es obligatorio.");
    } else {
      const ssrf = validateOutboundUrl(config.sitemapUrl);
      if (!ssrf.valid) {
        errors.push(ssrf.reason ?? "sitemapUrl inválida.");
      }
    }

    if (!isValidOrigin(config.origen)) {
      errors.push("origen es obligatorio y debe ser 'real' o 'prueba'.");
    }

    if (!isValidVerification(config.defaultVerificacion)) {
      errors.push(
        "defaultVerificacion es obligatorio y debe ser 'verificado', 'no_verificado' o 'desactualizado'."
      );
    }

    for (const field of [
      "includePatterns",
      "excludePatterns",
      "subSitemapIncludePatterns",
    ] as const) {
      const val = config[field];
      if (val !== undefined) {
        if (!Array.isArray(val) || !val.every((v) => typeof v === "string")) {
          errors.push(`${field} debe ser un array de strings regex.`);
        } else {
          for (const pat of val) {
            try {
              new RegExp(pat, "i");
            } catch {
              errors.push(`Patrón regex inválido en ${field}: '${pat}'.`);
            }
          }
        }
      }
    }

    if (
      config.maxUrlsPerRun !== undefined &&
      (typeof config.maxUrlsPerRun !== "number" ||
        !Number.isInteger(config.maxUrlsPerRun) ||
        config.maxUrlsPerRun < 1 ||
        config.maxUrlsPerRun > HARD_MAX_URLS_PER_RUN)
    ) {
      errors.push(
        `maxUrlsPerRun debe ser un entero entre 1 y ${HARD_MAX_URLS_PER_RUN}.`
      );
    }

    return { valid: errors.length === 0, errors };
  }

  private async fetchSitemapXmlText(
    url: string,
    userAgent: string,
    timeoutMs: number,
    abortSignal?: AbortSignal
  ): Promise<string> {
    const ssrf = validateOutboundUrl(url);
    if (!ssrf.valid) {
      throw new Error(`URL de sitemap bloqueada por SSRF: ${ssrf.reason}`);
    }

    const res = await this.fetchFn(url, {
      method: "GET",
      headers: {
        "User-Agent": userAgent,
        Accept: "application/xml,text/xml,application/gzip,*/*",
      },
      signal: abortSignal ?? AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(
        `Error HTTP ${res.status} al descargar sitemap ${url}.`
      );
    }

    const buf = Buffer.from(await res.arrayBuffer());
    return maybeGunzipBuffer(buf, url, res.headers.get("content-type"));
  }

  private async loadRobotsTxt(
    sitemapUrl: string,
    userAgent: string,
    timeoutMs: number,
    abortSignal?: AbortSignal
  ): Promise<ParsedRobotsTxt | null> {
    try {
      const origin = new URL(sitemapUrl).origin;
      const robotsUrl = `${origin}/robots.txt`;
      const ssrf = validateOutboundUrl(robotsUrl);
      if (!ssrf.valid) return null;

      const res = await this.fetchFn(robotsUrl, {
        method: "GET",
        headers: {
          "User-Agent": userAgent,
          Accept: "text/plain,*/*",
        },
        signal: abortSignal ?? AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        return null;
      }
      const text = await res.text();
      return parseRobotsTxt(text, userAgent);
    } catch {
      return null;
    }
  }

  public async fetchBatch(
    context: IngestionContext<SitemapJsonLdConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para sitemap-jsonld: ${validation.errors.join(" ")}`
      );
    }

    const fetchedAt = new Date();
    const userAgent = cfg.userAgent?.trim() || DEFAULT_USER_AGENT;
    const timeoutMs =
      typeof cfg.timeoutMs === "number" && cfg.timeoutMs > 0
        ? cfg.timeoutMs
        : DEFAULT_TIMEOUT_MS;
    const maxUrls = Math.min(
      Math.max(1, cfg.maxUrlsPerRun ?? DEFAULT_MAX_URLS_PER_RUN),
      HARD_MAX_URLS_PER_RUN
    );
    const maxSubSitemaps = Math.max(
      1,
      cfg.maxSubSitemaps ?? DEFAULT_MAX_SUB_SITEMAPS
    );
    const maxConsecutiveErrors = Math.max(
      1,
      cfg.maxConsecutiveErrors ?? DEFAULT_MAX_CONSECUTIVE_ERRORS
    );
    const respectRobotsTxt = cfg.respectRobotsTxt !== false;

    // 1. Cargar y parsear robots.txt del host
    const robots = respectRobotsTxt
      ? await this.loadRobotsTxt(
          cfg.sitemapUrl,
          userAgent,
          timeoutMs,
          context.abortSignal
        )
      : null;

    const baseDelayMs =
      typeof cfg.delayMs === "number" && cfg.delayMs >= 0
        ? cfg.delayMs
        : DEFAULT_DELAY_MS;
    const effectiveDelayMs =
      robots?.crawlDelayMs !== null && robots?.crawlDelayMs !== undefined
        ? Math.max(baseDelayMs, robots.crawlDelayMs)
        : baseDelayMs;

    // 2. Descargar sitemap raíz (y sub-sitemaps si es sitemapindex)
    const rootXml = await this.fetchSitemapXmlText(
      cfg.sitemapUrl,
      userAgent,
      timeoutMs,
      context.abortSignal
    );
    const rootParsed = parseSitemapXml(rootXml);

    let candidateUrls: string[] = [];
    let subSitemapsFetched = 0;

    if (rootParsed.kind === "sitemapindex") {
      const subInclude = compileRegexList(cfg.subSitemapIncludePatterns);
      const filteredSubs =
        subInclude.length > 0
          ? rootParsed.locs.filter((loc) =>
              subInclude.some((rx) => rx.test(loc))
            )
          : rootParsed.locs;

      for (const subUrl of filteredSubs.slice(0, maxSubSitemaps)) {
        if (context.abortSignal?.aborted) break;
        try {
          const subXml = await this.fetchSitemapXmlText(
            subUrl,
            userAgent,
            timeoutMs,
            context.abortSignal
          );
          const subParsed = parseSitemapXml(subXml);
          candidateUrls.push(...subParsed.locs);
          subSitemapsFetched += 1;
        } catch {
          // Continuar con el siguiente sub-sitemap si uno falló
        }
      }
    } else {
      candidateUrls = [...rootParsed.locs];
    }

    // 3. Filtrar URLs permitidas por patrones + SSRF + robots.txt + priorizar activas/nuevas sobre agotadas previas
    const skipNewOutOfStock = Boolean(cfg.skipNewOutOfStock);
    const knownTrackedSet = new Set(
      (cfg.knownTrackedUrls ?? []).map((u) => u.trim()).filter(Boolean)
    );
    const fetchPoolLimit = skipNewOutOfStock
      ? Math.min(Math.round(maxUrls * 2.5), HARD_MAX_URLS_PER_RUN)
      : maxUrls;

    const {
      allowed: targetUrls,
      skippedByRobots,
      deferredOutOfStock,
    } = filterProductUrls(candidateUrls, {
      includePatterns: cfg.includePatterns,
      excludePatterns: cfg.excludePatterns,
      robots,
      maxUrls: fetchPoolLimit,
      knownOutOfStockUrls: cfg.knownOutOfStockUrls,
      outOfStockRecheckRatio: cfg.outOfStockRecheckRatio,
    });

    // Consolidar siempre a 1 único merchant canónico por fuente/tienda (evita duplicados tipo
    // "Jumbo Argentina" vs "Jumbo Argentina IO" provenientes de dos bloques JSON-LD en el mismo host)
    const canonicalMerchantRef =
      cfg.merchantFallbackExternalRef?.trim() || `source:${context.source.id}`;
    let canonicalMerchant: RawMerchantRecord | null = null;
    const listingsByKey = new Map<string, RawListingRecord>();
    let urlsFetched = 0;
    let usefulListingsCount = 0;
    let skippedNewOutOfStock = 0;
    let consecutiveErrors = 0;
    let stoppedEarlyReason: string | null = null;
    const httpErrors: Array<{ url: string; status?: number; error?: string }> =
      [];

    for (let i = 0; i < targetUrls.length; i += 1) {
      if (skipNewOutOfStock && usefulListingsCount >= maxUrls) {
        break;
      }
      if (context.abortSignal?.aborted) {
        stoppedEarlyReason = "abort_signal";
        break;
      }

      const url = targetUrls[i];
      if (i > 0 && effectiveDelayMs > 0) {
        await this.sleepFn(effectiveDelayMs);
      }

      try {
        const res = await this.fetchFn(url, {
          method: "GET",
          headers: {
            "User-Agent": userAgent,
            Accept: "text/html,application/ld+json,application/json",
          },
          signal: context.abortSignal ?? AbortSignal.timeout(timeoutMs),
        });

        // Corte limpio e inmediato ante 403 o 429 (sin reintentar ni eludir)
        if (res.status === 403 || res.status === 429) {
          httpErrors.push({ url, status: res.status });
          stoppedEarlyReason = `http_${res.status}`;
          break;
        }

        if (res.status >= 500) {
          httpErrors.push({ url, status: res.status });
          consecutiveErrors += 1;
          if (consecutiveErrors >= maxConsecutiveErrors) {
            stoppedEarlyReason = `consecutive_5xx_${res.status}`;
            break;
          }
          continue;
        }

        if (!res.ok) {
          httpErrors.push({ url, status: res.status });
          continue;
        }

        consecutiveErrors = 0;
        urlsFetched += 1;
        const html = await res.text();

        const pageBatch = await this.jsonLdAdapter.fetchBatch({
          source: {
            ...context.source,
            connectorKey: this.jsonLdAdapter.metadata.key,
            config: {
              html,
              origen: cfg.origen,
              defaultVerificacion: cfg.defaultVerificacion,
              merchantFallbackName: cfg.merchantFallbackName,
              merchantFallbackExternalRef: cfg.merchantFallbackExternalRef,
              merchantFallbackTypeHint: cfg.merchantFallbackTypeHint,
              sourceUrl: url,
            },
          },
          requestedAt: context.requestedAt,
          abortSignal: context.abortSignal,
        });

        for (const m of pageBatch.merchants) {
          const cleanName = m.name.replace(/\s+io$/i, "").trim() || m.name;
          if (!canonicalMerchant) {
            canonicalMerchant = {
              ...m,
              externalRef: canonicalMerchantRef,
              name: cleanName,
              establishmentTypeHint:
                m.establishmentTypeHint ?? cfg.merchantFallbackTypeHint?.trim() ?? null,
            };
          } else {
            const prevMerchant: RawMerchantRecord = canonicalMerchant;
            const prefersCleanName =
              /\s+io$/i.test(prevMerchant.name.trim()) &&
              !/\s+io$/i.test(m.name.trim());
            canonicalMerchant = {
              ...prevMerchant,
              name: prefersCleanName ? cleanName : prevMerchant.name,
              websiteUrl: prevMerchant.websiteUrl ?? m.websiteUrl ?? null,
              legalName: prevMerchant.legalName ?? m.legalName ?? null,
              taxId: prevMerchant.taxId ?? m.taxId ?? null,
              establishmentTypeHint:
                prevMerchant.establishmentTypeHint ?? m.establishmentTypeHint ?? null,
            };
          }
        }

        // Deduplicar múltiples ofertas JSON-LD por misma URL de producto (ej. VTEX IO + ERP),
        // priorizando la oferta con GTIN-13 real y disponibilidad `disponible`.
        const scoreOffer = (l: RawListingRecord): number => {
          let score = 0;
          if (l.gtin && l.gtin.length >= 12) score += 4;
          else if (l.gtin) score += 1;
          if (l.availabilityStatus === "disponible") score += 2;
          if (l.brand) score += 1;
          return score;
        };

        let pageAddedUseful = false;
        for (const l of pageBatch.listings) {
          const normalizedListing: RawListingRecord = {
            ...l,
            merchantExternalRef: canonicalMerchantRef,
          };
          const isNewOutOfStock =
            skipNewOutOfStock &&
            normalizedListing.availabilityStatus === "no_disponible" &&
            !knownTrackedSet.has(url);
          if (isNewOutOfStock) {
            skippedNewOutOfStock += 1;
            continue;
          }
          const dedupKey = `${canonicalMerchantRef}::${normalizedListing.sourceUrl ?? normalizedListing.externalId ?? normalizedListing.rawTitle}`;
          const prev = listingsByKey.get(dedupKey);
          if (!prev || scoreOffer(normalizedListing) > scoreOffer(prev)) {
            listingsByKey.set(dedupKey, normalizedListing);
          }
          if (normalizedListing.availabilityStatus !== "no_disponible") {
            pageAddedUseful = true;
          }
        }
        if (pageAddedUseful) {
          usefulListingsCount += 1;
        }
      } catch (err: unknown) {
        httpErrors.push({
          url,
          error: err instanceof Error ? err.message : String(err),
        });
        consecutiveErrors += 1;
        if (consecutiveErrors >= maxConsecutiveErrors) {
          stoppedEarlyReason = "consecutive_network_errors";
          break;
        }
      }
    }

    return {
      sourceId: context.source.id,
      connectorKey: this.metadata.key,
      origen: cfg.origen,
      defaultVerificacion: cfg.defaultVerificacion,
      fetchedAt,
      merchants: canonicalMerchant ? [canonicalMerchant] : [],
      branches: [],
      listings: [...listingsByKey.values()],
      metadata: {
        sitemapUrl: cfg.sitemapUrl,
        sitemapKind: rootParsed.kind,
        subSitemapsFetched,
        sitemapUrlsDiscovered: candidateUrls.length,
        targetUrlsCount: targetUrls.length,
        urlsFetched,
        usefulListingsCount,
        skippedNewOutOfStock,
        urlsSkippedByRobots: skippedByRobots,
        deferredOutOfStock,
        effectiveDelayMs,
        stoppedEarlyReason,
        httpErrorsCount: httpErrors.length,
        httpErrorsSample: httpErrors.slice(0, 5),
      },
    };
  }
}
