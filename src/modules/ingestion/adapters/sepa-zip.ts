import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";

import { normalizeArgentineMeasure } from "@/modules/catalog/normalize";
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
  RawBranchRecord,
  RawListingRecord,
  RawMerchantRecord,
  RawVolumeTierRecord,
  SourceConfig,
} from "@/modules/ingestion/contracts";

import {
  asNonEmptyString,
  type FetchLike,
  isPlainObject,
  isValidOrigin,
  normalizeGtin,
} from "./helpers";
import { validateOutboundUrl } from "./ssrf";

export interface SepaZipConfig extends SourceConfig {
  /** URL oficial del ZIP diario SEPA (ej. datos.produccion.gob.ar/.../sepa_jueves.zip). */
  readonly zipUrl?: string;
  /** Buffer o ruta local opcional (útil para tests unitarios sin red). */
  readonly localZipPath?: string;
  readonly origen: DataOrigin;
  /** Umbral de frescura en horas para asignar `verificado` vs `desactualizado`. Default: 72. */
  readonly freshHoursThreshold?: number;
  /** Máximo de sucursales representativas de CABA/AMBA por cadena para controlar volumen (default: 1). */
  readonly maxBranchesPerChain?: number;
  /** Tope opcional de publicaciones por cadena (0 o undefined = sin tope). */
  readonly maxListingsPerChain?: number;
  /** Timeout HTTP para descarga del ZIP en ms (default: 45000). */
  readonly timeoutMs?: number;
  /** Precio mínimo razonable en ARS por debajo del cual se marca `no_verificado` (default: 10). */
  readonly minPlausiblePriceArs?: number;
  /** Filtrar estrictamente a CABA (AR-C) + AMBA (partidos/localidades dentro de AR-B). Default: true. */
  readonly filterCabaAmbaOnly?: boolean;
}

const ALLOWED_SEPA_OFFICIAL_HOSTS = new Set([
  "datos.produccion.gob.ar",
  "datos.gob.ar",
]);

/**
 * Localidades y partidos del AMBA (RMBA / 40 partidos) dentro de `AR-B`.
 * Se complementa con caja geográfica AMBA cuando hay coordenadas válidas.
 */
const AMBA_LOCALITY_TOKENS = new Set([
  "avellaneda",
  "sarandi",
  "wilde",
  "dock sud",
  "gerli",
  "pineiro",
  "lanus",
  "remedios de escalada",
  "valentin alsina",
  "monte chingolo",
  "lomas de zamora",
  "banfield",
  "temperley",
  "llavallol",
  "turdera",
  "quilmes",
  "bernal",
  "ezpeleta",
  "san francisco solano",
  "don bosco",
  "berazategui",
  "hudson",
  "ranelagh",
  "florencio varela",
  "almirante brown",
  "adrogue",
  "burzaco",
  "claypole",
  "longchamps",
  "glew",
  "rafael calzada",
  "jose marmol",
  "esteban echeverria",
  "monte grande",
  "luis guillon",
  "el jaguel",
  "canning",
  "ezeiza",
  "tristan suarez",
  "la matanza",
  "san justo",
  "ramos mejia",
  "lomas del mirador",
  "tablada",
  "la tablada",
  "aldo bonzi",
  "tapiales",
  "ciudad evita",
  "isidro casanova",
  "gregorio de laferrere",
  "gonzalez catan",
  "virrey del pino",
  "villa madero",
  "moron",
  "haedo",
  "castelar",
  "el palomar",
  "villa sarmiento",
  "ituzaingo",
  "hurlingham",
  "villa tesei",
  "william morris",
  "merlo",
  "san antonio de padua",
  "libertad",
  "moreno",
  "paso del rey",
  "trujui",
  "francisco alvarez",
  "tres de febrero",
  "caseros",
  "ciudadela",
  "santos lugares",
  "saenz pena",
  "villa bosch",
  "loma hermosa",
  "san martin",
  "general san martin",
  "villa ballester",
  "villa lynch",
  "jose leon suarez",
  "billinghurst",
  "vicente lopez",
  "olivos",
  "munro",
  "florida",
  "florida oeste",
  "villa martelli",
  "carapachay",
  "la lucila",
  "san isidro",
  "martinez",
  "beccar",
  "acassuso",
  "boulogne",
  "villa adelina",
  "san fernando",
  "victoria",
  "virreyes",
  "tigre",
  "don torcuato",
  "general pacheco",
  "pacheco",
  "el talar",
  "benavidez",
  "nordelta",
  "ricardo rojas",
  "troncos del talar",
  "malvinas argentinas",
  "tortuguitas",
  "grand bourg",
  "los polvorines",
  "pablo nogues",
  "ingeniero sourdeaux",
  "jose c paz",
  "san miguel",
  "bella vista",
  "muniz",
  "pilar",
  "del viso",
  "derqui",
  "presidente derqui",
  "escobar",
  "belen de escobar",
  "garin",
  "ingeniero maschwitz",
  "maquinista savio",
  "la plata",
  "city bell",
  "gonnet",
  "tolosa",
  "berisso",
  "ensenada",
  "san vicente",
  "alejandro korn",
  "presidente peron",
  "guernica",
  "general rodriguez",
  "marcos paz",
  "lujan",
  "canuelas",
  "campana",
  "zarate",
]);

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Valida coordenadas geográficas dentro del rango de Argentina.
 * Rechaza `0`, vacíos, NaN o coordenadas fuera de rango (nunca inventa `(lat, 0)`).
 */
export function parseValidArgentinaCoords(
  rawLat: string | undefined,
  rawLng: string | undefined
): { readonly lat: number; readonly lng: number } | null {
  if (!rawLat || !rawLng) return null;
  const latStr = rawLat.trim().replace(",", ".");
  const lngStr = rawLng.trim().replace(",", ".");
  if (latStr === "" || lngStr === "") return null;

  const lat = Number(latStr);
  const lng = Number(lngStr);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 || lng === 0) return null;
  // Rango geográfico de Argentina continental
  if (lat < -56 || lat > -21 || lng < -74 || lng > -53) return null;

  return { lat, lng };
}

/**
 * Determina si una sucursal SEPA pertenece a CABA (`AR-C`) o AMBA (`AR-B` + partido/localidad/bbox AMBA).
 */
export function isSepaBranchInCabaOrAmba(branch: {
  readonly provinceCode?: string;
  readonly locality?: string;
  readonly barrio?: string;
  readonly name?: string;
  readonly lat?: number | null;
  readonly lng?: number | null;
}): boolean {
  const prov = (branch.provinceCode ?? "").trim().toUpperCase();
  if (prov === "AR-C" || prov === "CABA" || prov === "CF") {
    return true;
  }

  // Si tiene coordenadas válidas dentro de la caja geográfica de CABA/AMBA
  if (
    typeof branch.lat === "number" &&
    typeof branch.lng === "number" &&
    branch.lat >= -35.05 &&
    branch.lat <= -34.25 &&
    branch.lng >= -59.05 &&
    branch.lng <= -57.85
  ) {
    return true;
  }

  if (prov === "AR-B" || prov === "") {
    const candidates = [branch.locality, branch.barrio, branch.name]
      .filter((v): v is string => Boolean(v && v.trim().length > 0))
      .map(normalizeText);

    for (const cand of candidates) {
      if (AMBA_LOCALITY_TOKENS.has(cand)) return true;
      for (const token of AMBA_LOCALITY_TOKENS) {
        if (cand.includes(token)) return true;
      }
    }
  }

  return false;
}

/**
 * Parsea un CSV delimitado por `|` (formato oficial SEPA) ignorando líneas de pie de actualización.
 */
export function parsePipeSeparatedRows(
  text: string
): Record<string, string>[] {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/);
  const rows: Record<string, string>[] = [];
  let headers: string[] | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // SEPA suele incluir al pie una línea tipo "última actualización: 2026-12-17..." sin pipes
    if (!line.includes("|")) continue;

    const cells = line.split("|").map((c) => c.trim());
    if (!headers) {
      headers = cells.map((h) => h.toLowerCase());
      continue;
    }

    const row: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      const key = headers[i];
      if (!key) continue;
      row[key] = cells[i] ?? "";
    }
    rows.push(row);
  }

  return rows;
}

function parsePositiveNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(",", ".");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function resolveSepaTimestampAndVerification(
  rawTimestamp: string | undefined,
  now: Date,
  freshHoursThreshold: number
): { readonly observedAt: Date; readonly baseVerification: VerificationStatus } {
  if (rawTimestamp && rawTimestamp.trim().length > 0) {
    const parsed = new Date(rawTimestamp.trim());
    if (!Number.isNaN(parsed.getTime())) {
      const ageHours = (now.getTime() - parsed.getTime()) / (3600 * 1000);
      return {
        observedAt: parsed,
        baseVerification:
          ageHours <= freshHoursThreshold ? "verificado" : "desactualizado",
      };
    }
  }
  return { observedAt: now, baseVerification: "no_verificado" };
}

/**
 * Parsea un único sub-ZIP (o conjunto de 3 CSVs SEPA: `comercio.csv`, `sucursales.csv`, `productos.csv`)
 * y genera `merchants`, `branches` y `listings` filtrados a CABA/AMBA con precios CON IVA.
 */
export function parseSepaChainCsvs(input: {
  readonly comercioCsv: string;
  readonly sucursalesCsv: string;
  readonly productosCsv: string;
  readonly origen: DataOrigin;
  readonly filterCabaAmbaOnly: boolean;
  readonly maxBranchesPerChain: number;
  readonly maxListingsPerChain?: number;
  readonly freshHoursThreshold: number;
  readonly minPlausiblePriceArs: number;
  readonly now?: Date;
}): {
  readonly merchant: RawMerchantRecord | null;
  readonly branches: readonly RawBranchRecord[];
  readonly listings: readonly RawListingRecord[];
  readonly stats: {
    readonly totalBranchesInFile: number;
    readonly ambaBranchesFound: number;
    readonly selectedBranches: number;
    readonly anomalyListingsCount: number;
    readonly invalidPriceSkipped: number;
  };
} {
  const now = input.now ?? new Date();
  const comercioRows = parsePipeSeparatedRows(input.comercioCsv);
  const sucursalesRows = parsePipeSeparatedRows(input.sucursalesCsv);
  const productosRows = parsePipeSeparatedRows(input.productosCsv);

  const comercio = comercioRows[0];
  if (!comercio) {
    return {
      merchant: null,
      branches: [],
      listings: [],
      stats: {
        totalBranchesInFile: sucursalesRows.length,
        ambaBranchesFound: 0,
        selectedBranches: 0,
        anomalyListingsCount: 0,
        invalidPriceSkipped: 0,
      },
    };
  }

  const idComercio = comercio.id_comercio || "unknown";
  const idBandera = comercio.id_bandera || "1";
  const merchantRef = `sepa:${idComercio}:${idBandera}`;
  const merchantName =
    asNonEmptyString(comercio.comercio_bandera_nombre) ??
    asNonEmptyString(comercio.comercio_razon_social) ??
    `Comercio SEPA ${idComercio}`;

  const rawWebsite = asNonEmptyString(comercio.comercio_bandera_url);
  const websiteUrl = rawWebsite
    ? /^https?:\/\//i.test(rawWebsite)
      ? rawWebsite
      : `https://${rawWebsite}`
    : null;

  const { observedAt, baseVerification } = resolveSepaTimestampAndVerification(
    comercio.comercio_ultima_actualizacion,
    now,
    input.freshHoursThreshold
  );

  // Filtrar sucursales por CABA/AMBA
  const ambaBranchesRaw = sucursalesRows
    .map((s) => {
      const coords = parseValidArgentinaCoords(
        s.sucursales_latitud,
        s.sucursales_longitud
      );
      return {
        raw: s,
        idSucursal: s.id_sucursal || "",
        coords,
        inAmba: isSepaBranchInCabaOrAmba({
          provinceCode: s.sucursales_provincia,
          locality: s.sucursales_localidad,
          barrio: s.sucursales_barrio,
          name: s.sucursales_nombre,
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
        }),
      };
    })
    .filter((b) => (input.filterCabaAmbaOnly ? b.inAmba : true));

  if (ambaBranchesRaw.length === 0) {
    return {
      merchant: null,
      branches: [],
      listings: [],
      stats: {
        totalBranchesInFile: sucursalesRows.length,
        ambaBranchesFound: 0,
        selectedBranches: 0,
        anomalyListingsCount: 0,
        invalidPriceSkipped: 0,
      },
    };
  }

  // Contar cuántas filas de productos tiene cada sucursal para preferir bocas completas en CABA
  const productCountByBranchId = new Map<string, number>();
  for (const row of productosRows) {
    const bid = row.id_sucursal || "";
    if (!bid) continue;
    productCountByBranchId.set(bid, (productCountByBranchId.get(bid) ?? 0) + 1);
  }

  // Priorizar sucursales con coordenadas válidas, luego CABA (`AR-C`) ordenando por surtido DESC
  // (para preferir mayorista completo en CABA sobre sucursal express), y en `AR-B` priorizar
  // cercanía al centro de CABA (Obelisco: -34.6037, -58.3816) para preferir primer cordón AMBA.
  const CABA_CENTER_LAT = -34.6037;
  const CABA_CENTER_LNG = -58.3816;
  const approxDistSqToCaba = (
    coords: { readonly lat: number; readonly lng: number } | null
  ): number => {
    if (!coords) return Number.POSITIVE_INFINITY;
    const dLat = coords.lat - CABA_CENTER_LAT;
    const dLng = (coords.lng - CABA_CENTER_LNG) * 0.82;
    return dLat * dLat + dLng * dLng;
  };

  const sortedBranches = [...ambaBranchesRaw].sort((a, b) => {
    const aHasCoords = a.coords ? 1 : 0;
    const bHasCoords = b.coords ? 1 : 0;
    if (aHasCoords !== bHasCoords) return bHasCoords - aHasCoords;
    const aCaba = (a.raw.sucursales_provincia ?? "").toUpperCase() === "AR-C" ? 1 : 0;
    const bCaba = (b.raw.sucursales_provincia ?? "").toUpperCase() === "AR-C" ? 1 : 0;
    if (aCaba !== bCaba) return bCaba - aCaba;
    if (aCaba === 1 && bCaba === 1) {
      const aCount = productCountByBranchId.get(a.idSucursal) ?? 0;
      const bCount = productCountByBranchId.get(b.idSucursal) ?? 0;
      if (aCount !== bCount) return bCount - aCount;
    }
    return approxDistSqToCaba(a.coords) - approxDistSqToCaba(b.coords);
  });

  const selectedBranchesRaw = sortedBranches.slice(
    0,
    Math.max(1, input.maxBranchesPerChain)
  );
  const selectedBranchIds = new Set(selectedBranchesRaw.map((b) => b.idSucursal));

  const merchant: RawMerchantRecord = {
    externalRef: merchantRef,
    name: merchantName,
    legalName: asNonEmptyString(comercio.comercio_razon_social),
    taxId: asNonEmptyString(comercio.comercio_cuit),
    websiteUrl,
    establishmentTypeHint:
      asNonEmptyString(selectedBranchesRaw[0]?.raw.sucursales_tipo) ??
      "mayorista",
    rawData: {
      sepaIdComercio: idComercio,
      sepaIdBandera: idBandera,
      ultimaActualizacion: comercio.comercio_ultima_actualizacion ?? null,
      versionSepa: comercio.comercio_version_sepa ?? null,
    },
  };

  const branches: RawBranchRecord[] = selectedBranchesRaw.map((b) => {
    const calle = asNonEmptyString(b.raw.sucursales_calle);
    const numero = asNonEmptyString(b.raw.sucursales_numero);
    const addressLine = [calle, numero].filter(Boolean).join(" ") || null;
    const provCode = (b.raw.sucursales_provincia ?? "").toUpperCase();
    return {
      merchantExternalRef: merchantRef,
      name: asNonEmptyString(b.raw.sucursales_nombre),
      addressLine,
      locality:
        asNonEmptyString(b.raw.sucursales_localidad) ??
        asNonEmptyString(b.raw.sucursales_barrio),
      province: provCode === "AR-C" ? "CABA" : provCode === "AR-B" ? "Buenos Aires" : provCode || null,
      postalCode: asNonEmptyString(b.raw.sucursales_codigo_postal),
      countryCode: "AR",
      latitude: b.coords?.lat ?? null,
      longitude: b.coords?.lng ?? null,
      rawData: {
        sepaIdSucursal: b.idSucursal,
        sepaTipo: b.raw.sucursales_tipo ?? null,
        sepaProvincia: provCode || null,
      },
    };
  });

  const listings: RawListingRecord[] = [];
  const seenExternalIds = new Set<string>();
  let anomalyListingsCount = 0;
  let invalidPriceSkipped = 0;

  for (const row of productosRows) {
    if (
      input.maxListingsPerChain &&
      input.maxListingsPerChain > 0 &&
      listings.length >= input.maxListingsPerChain
    ) {
      break;
    }

    const idSucursal = row.id_sucursal || "";
    if (!selectedBranchIds.has(idSucursal)) continue;

    const title = asNonEmptyString(row.productos_descripcion);
    if (!title) continue;

    // Usar SIEMPRE precio CON IVA (nunca mezclar sin_iva)
    const unitWithIva = parsePositiveNumber(
      row.productos_precio_unitario_con_iva ??
        row.productos_precio_lista ??
        row.precio_unitario_bulto_por_unidad_venta_con_iva ??
        row.productos_precio_unitario_bulto_por_unidad_venta_con_iva
    );
    const bultoWithIva = parsePositiveNumber(
      row.precio_bulto_con_iva ?? row.productos_precio_bulto_con_iva
    );
    const unidadVentaRaw = Number.parseInt(
      row.unidad_venta ?? row.productos_unidad_venta ?? "1",
      10
    );
    const unidadVenta =
      Number.isInteger(unidadVentaRaw) && unidadVentaRaw >= 1
        ? unidadVentaRaw
        : 1;

    const effectiveUnitPrice =
      unitWithIva ??
      (bultoWithIva !== null ? bultoWithIva / unidadVenta : null);

    if (effectiveUnitPrice === null || effectiveUnitPrice <= 0) {
      invalidPriceSkipped += 1;
      continue;
    }

    const gtin =
      normalizeGtin(row.id_producto) ?? normalizeGtin(row.id_dun_14);
    const externalId = `${idSucursal}:${gtin ?? row.id_producto ?? title.slice(0, 40)}`;
    if (seenExternalIds.has(externalId)) continue;
    seenExternalIds.add(externalId);

    const rawBrand = asNonEmptyString(row.productos_marca);
    const brand =
      rawBrand && !/^sin\s+marca$/i.test(rawBrand) ? rawBrand : null;

    // Detección de anomalías técnicas (sin inventar precios ni juzgar intención)
    const qualityFlags: string[] = [];
    if (effectiveUnitPrice < input.minPlausiblePriceArs) {
      qualityFlags.push("precio_atipico_bajo");
    } else if (effectiveUnitPrice < 100) {
      // Caso extremo de 1 solo comercio (ej. chocolate 100 g a $ 90): precio < $ 100 en
      // producto con peso/volumen sustancial (>= 50 g o >= 100 ml) y que no sea caramelo/chicle/bolsa.
      const measure = normalizeArgentineMeasure({ title });
      const hasSubstantialMeasure =
        measure !== null &&
        ((measure.presentationUnit === "g" && measure.numericQuantity >= 50) ||
          measure.presentationUnit === "kg" ||
          (measure.presentationUnit === "ml" && measure.numericQuantity >= 100) ||
          measure.presentationUnit === "l");
      const isTinyUnitOrBag = /\b(?:bolsas?|caramelos?|chicles?|sobrecitos?)\b/i.test(
        title
      );
      if (hasSubstantialMeasure && !isTinyUnitOrBag) {
        qualityFlags.push("precio_atipico_bajo");
      }
    }
    if (/\(z\)\s*$/i.test(title)) {
      qualityFlags.push("possible_discontinued_erp_suffix_z");
    }

    const volumeTiers: RawVolumeTierRecord[] = [];
    if (unidadVenta > 1 && bultoWithIva !== null) {
      const bultoPerUnit = bultoWithIva / unidadVenta;
      const relDiff =
        Math.abs(effectiveUnitPrice - bultoPerUnit) /
        Math.max(effectiveUnitPrice, 1);
      if (relDiff > 0.35) {
        qualityFlags.push("discrepancia_unitario_bulto");
      } else {
        volumeTiers.push({
          minQuantity: unidadVenta,
          maxQuantity: null,
          unitPrice: bultoPerUnit.toFixed(2),
        });
      }
    }

    let verificacion: VerificationStatus = baseVerification;
    if (qualityFlags.length > 0) {
      verificacion = "no_verificado";
      anomalyListingsCount += 1;
    }

    listings.push({
      externalId,
      merchantExternalRef: merchantRef,
      gtin,
      brand,
      rawTitle: title,
      sourceUrl: websiteUrl,
      unitPrice: effectiveUnitPrice.toFixed(2),
      currency: "ARS",
      origen: input.origen,
      verificacion,
      availabilityStatus: "desconocido",
      observedAt,
      volumeTiers: volumeTiers.length > 0 ? volumeTiers : undefined,
      shippingOptions: [
        {
          modality: "retiro_en_local",
          costType: "envio_gratis_confirmado",
          cost: "0.00",
          currency: "ARS",
          notes: "Salón de ventas mayorista (SEPA oficial)",
        },
        {
          modality: "envio",
          costType: "no_informado",
          cost: null,
          currency: "ARS",
        },
      ],
      rawData: {
        sepaIdComercio: idComercio,
        sepaIdSucursal: idSucursal,
        ...(gtin ? { gtin } : {}),
        ...(brand ? { brand } : {}),
        unidadVenta,
        precioBultoConIva: bultoWithIva,
        ...(qualityFlags.length > 0 ? { qualityFlags } : {}),
      },
    });
  }

  return {
    merchant,
    branches,
    listings,
    stats: {
      totalBranchesInFile: sucursalesRows.length,
      ambaBranchesFound: ambaBranchesRaw.length,
      selectedBranches: selectedBranchesRaw.length,
      anomalyListingsCount,
      invalidPriceSkipped,
    },
  };
}

/**
 * Adaptador enchufable `sepa-zip` para datasets oficiales de Datos Abiertos SEPA (CC BY 4.0).
 * - Descarga en un directorio temporal (y lo limpia al terminar) el ZIP diario.
 * - Descomprime los sub-ZIPs por cadena y filtra estrictamente a CABA (`AR-C`) + AMBA.
 * - Usa siempre precios CON IVA, extrae EAN-13, sucursales PostGIS válidas y escalas por bulto.
 */
export class SepaZipAdapter implements ConnectorAdapter<SepaZipConfig> {
  public readonly metadata: ConnectorMetadata = {
    key: "sepa-zip",
    name: "Adaptador Oficial SEPA (ZIP de CSVs CC BY 4.0)",
    version: "1.0.0",
    protocol: "sepa_zip",
    description:
      "Ingesta datasets oficiales SEPA (datos.produccion.gob.ar) filtrados a CABA/AMBA con precios con IVA, EAN-13, sucursales PostGIS válidas y escalas por bulto.",
  };

  private readonly fetchFn: FetchLike;
  private readonly allowAnyHostForTest: boolean;

  constructor(deps?: {
    readonly fetchFn?: FetchLike;
    readonly allowAnyHostForTest?: boolean;
  }) {
    this.fetchFn = deps?.fetchFn ?? fetch;
    this.allowAnyHostForTest = Boolean(deps?.allowAnyHostForTest);
  }

  public validateConfig(config: unknown): ConfigValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(config)) {
      return { valid: false, errors: ["config debe ser un objeto JSON."] };
    }

    if (
      typeof config.zipUrl !== "string" &&
      typeof config.localZipPath !== "string"
    ) {
      errors.push("Debe especificar zipUrl (o localZipPath en tests).");
    }

    if (typeof config.zipUrl === "string") {
      const ssrf = validateOutboundUrl(config.zipUrl, {
        allowPrivateHostsForTest: this.allowAnyHostForTest,
      });
      if (!ssrf.valid) {
        errors.push(ssrf.reason ?? "zipUrl inválida.");
      } else if (!this.allowAnyHostForTest) {
        const host = new URL(config.zipUrl).hostname.toLowerCase();
        if (!ALLOWED_SEPA_OFFICIAL_HOSTS.has(host)) {
          errors.push(
            `Host '${host}' no pertenece a los portales oficiales SEPA permitidos (${[...ALLOWED_SEPA_OFFICIAL_HOSTS].join(", ")}).`
          );
        }
      }
    }

    if (!isValidOrigin(config.origen)) {
      errors.push("origen es obligatorio y debe ser 'real' o 'prueba'.");
    }

    return { valid: errors.length === 0, errors };
  }

  public async fetchBatch(
    context: IngestionContext<SepaZipConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para sepa-zip: ${validation.errors.join(" ")}`
      );
    }

    const fetchedAt = new Date();
    const freshHoursThreshold = cfg.freshHoursThreshold ?? 72;
    const maxBranchesPerChain = cfg.maxBranchesPerChain ?? 1;
    const maxListingsPerChain = cfg.maxListingsPerChain;
    const minPlausiblePriceArs = cfg.minPlausiblePriceArs ?? 10;
    const filterCabaAmbaOnly = cfg.filterCabaAmbaOnly !== false;

    let tmpDir: string | null = null;
    let outerZipPath: string;

    try {
      if (cfg.localZipPath) {
        outerZipPath = cfg.localZipPath;
      } else {
        const timeoutMs = cfg.timeoutMs ?? 45_000;
        const timeoutSignal = AbortSignal.timeout(timeoutMs);
        const signal = context.abortSignal
          ? AbortSignal.any([context.abortSignal, timeoutSignal])
          : timeoutSignal;

        const response = await this.fetchFn(cfg.zipUrl!, {
          method: "GET",
          headers: {
            "User-Agent": "ComparadorPreciosAR/1.0 (open data CC-BY-4.0)",
          },
          signal,
        });
        if (!response.ok) {
          throw new Error(
            `Error HTTP ${response.status} descargando SEPA ZIP desde ${cfg.zipUrl}.`
          );
        }

        tmpDir = await mkdtemp(path.join(os.tmpdir(), "sepa-zip-"));
        outerZipPath = path.join(tmpDir, "sepa.zip");
        const buf = Buffer.from(await response.arrayBuffer());
        await writeFile(outerZipPath, buf);
      }

      const outerZip = new AdmZip(outerZipPath);
      const outerEntries = outerZip.getEntries();

      const allMerchants: RawMerchantRecord[] = [];
      const allBranches: RawBranchRecord[] = [];
      const allListings: RawListingRecord[] = [];
      let chainsInspected = 0;
      let chainsInCabaAmba = 0;
      let totalAnomalies = 0;
      let totalInvalidPrices = 0;

      const processInnerZip = (innerZip: AdmZip): void => {
        chainsInspected += 1;
        let comercioCsv = "";
        let sucursalesCsv = "";
        let productosCsv = "";

        for (const entry of innerZip.getEntries()) {
          if (entry.isDirectory) continue;
          const lowerName = path.basename(entry.entryName).toLowerCase();
          if (lowerName === "comercio.csv") {
            comercioCsv = entry.getData().toString("utf8");
          } else if (lowerName === "sucursales.csv") {
            sucursalesCsv = entry.getData().toString("utf8");
          } else if (lowerName === "productos.csv") {
            productosCsv = entry.getData().toString("utf8");
          }
        }

        if (!comercioCsv || !sucursalesCsv || !productosCsv) return;

        const parsed = parseSepaChainCsvs({
          comercioCsv,
          sucursalesCsv,
          productosCsv,
          origen: cfg.origen,
          filterCabaAmbaOnly,
          maxBranchesPerChain,
          maxListingsPerChain,
          freshHoursThreshold,
          minPlausiblePriceArs,
          now: fetchedAt,
        });

        totalAnomalies += parsed.stats.anomalyListingsCount;
        totalInvalidPrices += parsed.stats.invalidPriceSkipped;

        if (parsed.merchant) {
          chainsInCabaAmba += 1;
          allMerchants.push(parsed.merchant);
          allBranches.push(...parsed.branches);
          allListings.push(...parsed.listings);
        }
      };

      const innerZipEntries = outerEntries.filter(
        (e) => !e.isDirectory && e.entryName.toLowerCase().endsWith(".zip")
      );

      if (innerZipEntries.length > 0) {
        for (const entry of innerZipEntries) {
          const innerBuf = entry.getData();
          if (innerBuf.length < 22) continue;
          try {
            processInnerZip(new AdmZip(innerBuf));
          } catch {
            // Sub-ZIP dañado aislado sin abortar las demás cadenas
          }
        }
      } else {
        // Caso en que el ZIP ya contiene directamente comercio.csv / sucursales.csv / productos.csv
        processInnerZip(outerZip);
      }

      return {
        sourceId: context.source.id,
        connectorKey: this.metadata.key,
        origen: cfg.origen,
        defaultVerificacion: "verificado",
        fetchedAt,
        merchants: allMerchants,
        branches: allBranches,
        listings: allListings,
        metadata: {
          chainsInspected,
          chainsInCabaAmba,
          totalAnomalies,
          totalInvalidPrices,
          maxBranchesPerChain,
        },
      };
    } finally {
      if (tmpDir) {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }
}
