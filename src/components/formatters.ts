import type {
  AvailabilityStatus,
  DeliveryModality,
  ShippingCostType,
  VerificationStatus,
} from "@/modules/db/schema/enums";
import type { BlockingDiagnostic } from "@/modules/optimizer/types";
import type { BudgetMode, EmptySearchDiagnostic } from "@/modules/search-lists";

const STORE_NAME_OVERRIDES: Readonly<Record<string, string>> = {
  "hipermayorista makro": "Makro",
  "mayorista makro": "Makro",
  makro: "Makro",
  "mayorista yaguar": "Yaguar",
  yaguar: "Yaguar",
  maxiconsumo: "Maxiconsumo",
  "nini centro de compras mayoristas": "Nini Mayorista",
  nini: "Nini Mayorista",
  diarco: "Diarco",
  "mayorista vital": "Vital",
  "supermercado mayorista vital": "Vital",
  vital: "Vital",
  "mayorista basualdo": "Basualdo",
  "distribuidora basualdo": "Basualdo",
  "jumbo argentina": "Jumbo",
  "jumbo argentina io": "Jumbo",
  "supermercados dia": "Día Online",
  "farmacity arg": "The Food Market",
  "disco argentina": "Disco",
  disco: "Disco",
  "vea argentina": "Vea",
  vea: "Vea",
};

const LOWERCASE_WORDS = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "y",
  "e",
  "en",
  "con",
  "sin",
  "para",
  "por",
  "al",
  "a",
  "o",
  "u",
  "x",
]);

const PRESERVED_ACRONYMS = new Set([
  "TACC",
  "AFA",
  "SPF",
  "UV",
  "UVA",
  "UVB",
  "PH",
  "XL",
  "XXL",
  "XS",
  "LED",
  "USB",
  "BB",
  "CC",
  "SEPA",
  "CABA",
  "AMBA",
  "PET",
]);

const ESTABLISHMENT_LABELS: Readonly<Record<string, string>> = {
  mayorista: "Mayorista",
  supermercado: "Supermercado",
  autoservicio: "Autoservicio",
  almacen: "Almacén",
  kiosco: "Kiosco",
  minimercado: "Minimercado",
  distribuidora: "Distribuidora",
  minorista: "Minorista",
  especializado: "Especializado",
  especializado_dietetica: "Dietética",
  dietetica: "Dietética",
  vinoteca: "Vinoteca",
  farmacia: "Farmacia",
  perfumeria: "Perfumería",
  panaderia: "Panadería",
  petshop: "Pet shop",
};

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#8211;|&ndash;/gi, "–")
    .replace(/&#8212;|&mdash;/gi, "—")
    .replace(/&nbsp;/gi, " ");
}

function isPredominantlyUppercase(text: string): boolean {
  const letters = text.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g);
  if (!letters || letters.length < 4) return false;
  const upperCount = letters.filter((ch) => ch === ch.toUpperCase()).length;
  return upperCount / letters.length >= 0.78;
}

function capitalizeWord(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * Formatea precios en formato argentino limpio:
 * por defecto omite `,00` cuando es entero (`$ 2.900`) y conserva centavos cuando existen (`$ 748,02`).
 * Con `{ alwaysShowCents: true }` fuerza 2 decimales consistentes (útil en tablas comparativas).
 */
export function formatArs(
  value: string | number | null | undefined,
  currency = "ARS",
  options?: { readonly alwaysShowCents?: boolean }
): string {
  if (value === null || value === undefined) return "A consultar";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "A consultar";
  const hasCents =
    Boolean(options?.alwaysShowCents) || Math.abs(Math.round(num * 100) % 100) > 0;
  const prefix = currency === "ARS" ? "$" : currency;
  return `${prefix} ${num.toLocaleString("es-AR", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Suaviza nombres de comercios que llegan en mayúsculas desde fuentes oficiales
 * sin alterar los datos originales almacenados en la base.
 */
export function formatStoreName(name: string): string {
  const cleaned = decodeBasicEntities(name).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  const override = STORE_NAME_OVERRIDES[cleaned.toLowerCase()];
  if (override) return override;

  if (!isPredominantlyUppercase(cleaned)) {
    return cleaned;
  }

  return cleaned
    .split(" ")
    .map((token, idx) => {
      const upper = token.toUpperCase();
      if (PRESERVED_ACRONYMS.has(upper)) return upper;
      const lower = token.toLowerCase();
      if (idx > 0 && LOWERCASE_WORDS.has(lower)) return lower;
      return capitalizeWord(token);
    })
    .join(" ");
}

/**
 * Detecta sufijo de posible artículo discontinuado en ERP (ej. "(z)" al final del título).
 */
export function hasPossibleDiscontinuedSuffix(title: string): boolean {
  return /\(z\)\s*$/i.test(title.trim());
}

/**
 * Detecta títulos mayoristas con indicación de bulto/display entre paréntesis
 * cuyo precio publicado corresponde a la unidad individual (ej. "(x24un)", "(x 12un)").
 */
export function isUnitPriceInsidePackTitle(title: string): boolean {
  return /\(\s*x\s*\d+\s*(?:unid(?:ades)?|un|u)\s*\)/i.test(title);
}

/**
 * Limpieza visual suave para títulos de productos (ej. descripciones SEPA en MAYÚSCULAS),
 * preservando unidades de medida y sin ocultar indicadores como `(z)`.
 */
export function formatProductTitle(title: string): string {
  const cleaned = decodeBasicEntities(title).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  if (!isPredominantlyUppercase(cleaned)) {
    // Suaviza palabras sueltas en MAYÚSCULAS largas dentro de títulos mixtos (ej. "Yogur DESCREMADO Vainilla"),
    // preservando siglas conocidas y la marca/token inicial (ej. "GALLO arroz ...").
    return cleaned
      .split(" ")
      .map((word, idx) => {
        if (idx === 0) return word;
        const bare = word.replace(/^[("'“‘]+|[)"'”’.,;:!?]+$/g, "");
        if (
          bare.length >= 5 &&
          /^[A-ZÁÉÍÓÚÜÑ]+$/.test(bare) &&
          !PRESERVED_ACRONYMS.has(bare)
        ) {
          const lower = bare.toLowerCase();
          const replacement = LOWERCASE_WORDS.has(lower)
            ? lower
            : capitalizeWord(bare);
          return word.replace(bare, replacement);
        }
        return word;
      })
      .join(" ");
  }

  // Separar formatos pegados frecuentes en listados mayoristas (ej. PQX500G, X12U, ROLX50ML)
  const spaced = cleaned
    .replace(/\bPQX\s*(\d+)/gi, "Paq. x $1")
    .replace(/\bX(\d+(?:[.,]\d+)?)\s*(KG|GRS?|G|ML|CC|LTS?|L|UNID?|U)\b/gi, "x $1 $2")
    .replace(/\b(\d+(?:[.,]\d+)?)(KG|GRS?|G|ML|CC|LTS?|L|UNID?|U)\b/gi, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();

  const words = spaced.split(" ");
  return words
    .map((word, idx) => {
      const bare = word.replace(/[.,()]/g, "");
      const upper = bare.toUpperCase();

      if (PRESERVED_ACRONYMS.has(upper)) {
        return word.toUpperCase();
      }
      if (/^(KG|KGS)$/i.test(bare)) return word.toLowerCase().replace("kgs", "kg");
      if (/^(GR|GRS|G)$/i.test(bare)) return "g";
      if (/^(ML)$/i.test(bare)) return "ml";
      if (/^(CC)$/i.test(bare)) return "cc";
      if (/^(LT|LTS|L)$/i.test(bare)) return "L";
      if (/^(UN|UNID|U)$/i.test(bare)) return "u.";
      if (/^x$/i.test(bare)) return "x";
      if (/^\d/.test(word)) return word.toLowerCase();

      const lower = word.toLowerCase();
      if (idx > 0 && LOWERCASE_WORDS.has(lower)) {
        return lower;
      }
      return capitalizeWord(word);
    })
    .join(" ");
}

/**
 * Formatea una marca para pantalla suavizando mayúsculas gritonas.
 */
export function formatBrandName(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const cleaned = decodeBasicEntities(brand).replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  if (!isPredominantlyUppercase(cleaned)) return cleaned;
  return cleaned
    .split(" ")
    .map((w, idx) => {
      if (PRESERVED_ACRONYMS.has(w.toUpperCase())) return w.toUpperCase();
      if (idx > 0 && LOWERCASE_WORDS.has(w.toLowerCase())) return w.toLowerCase();
      return capitalizeWord(w);
    })
    .join(" ");
}

export function isSnapshotSourceName(sourceName: string): boolean {
  const cleaned = decodeBasicEntities(sourceName).trim().toLowerCase();
  if (!cleaned) return false;
  return (
    cleaned.includes("master-csv-restore") ||
    cleaned.includes("csv-snapshot") ||
    cleaned.includes("static-catalog") ||
    cleaned.includes("snapshot")
  );
}

/**
 * Devuelve el nombre corto de la fuente para la línea discreta de frescura.
 */
export function formatSourceShortName(sourceName: string): string {
  const cleaned = decodeBasicEntities(sourceName).trim();
  if (!cleaned) return "";
  if (isSnapshotSourceName(cleaned)) return "Catálogo de referencia";
  if (/^sepa\b/i.test(cleaned)) return "SEPA";
  const withoutParens = cleaned.replace(/\s*\([^)]*\)\s*$/g, "").trim();
  return formatStoreName(withoutParens || cleaned);
}

export function formatDateTimeAr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDateShortAr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export interface FreshnessDisplay {
  readonly label: string;
  readonly ageOnly: string;
  readonly isStale: boolean;
  readonly isSnapshot: boolean;
  readonly fullDateTitle: string;
}

/**
 * Texto tranquilo y breve de actualización (ej. "Hoy · Carrefour", "Catálogo de referencia").
 */
export function formatFreshness(
  observedAt: string,
  sourceName: string,
  verificacion?: VerificationStatus,
  nowMs = Date.now()
): FreshnessDisplay {
  const date = new Date(observedAt);
  const isSnapshot = isSnapshotSourceName(sourceName);
  const shortSource = formatSourceShortName(sourceName);

  if (Number.isNaN(date.getTime())) {
    return {
      label: isSnapshot ? "Catálogo de referencia" : shortSource || "Actualizado recientemente",
      ageOnly: isSnapshot ? "Catálogo de referencia" : "Reciente",
      isStale: verificacion === "desactualizado",
      isSnapshot,
      fullDateTitle: observedAt,
    };
  }

  const diffMs = Math.max(0, nowMs - date.getTime());
  const diffHours = diffMs / (1000 * 60 * 60);
  const diffDays = Math.floor(diffHours / 24);

  let ageOnly: string;
  if (diffHours < 24) {
    ageOnly = "Hoy";
  } else if (diffDays === 1) {
    ageOnly = "Ayer";
  } else if (diffDays < 30) {
    ageOnly = `Hace ${diffDays} días`;
  } else {
    const months = Math.floor(diffDays / 30);
    ageOnly = months === 1 ? "Hace 1 mes" : `Hace ${months} meses`;
  }

  const isStale = diffDays >= 7;
  const label = isSnapshot
    ? `Catálogo de referencia · ${ageOnly}`
    : shortSource
      ? `${ageOnly} · ${shortSource}`
      : ageOnly;

  return {
    label,
    ageOnly: isSnapshot ? `Catálogo (${ageOnly})` : ageOnly,
    isStale,
    isSnapshot,
    fullDateTitle: isSnapshot
      ? `Precio cargado desde catálogo de referencia (sin sync diario) · ${formatDateTimeAr(observedAt)}`
      : `Actualizado el ${formatDateTimeAr(observedAt)}`,
  };
}

export interface ShippingBadgeDisplay {
  readonly label: string;
  readonly tone: "ok" | "neutral" | "warn";
  readonly tooltip?: string;
}

/**
 * Etiqueta humana y clara para cada modalidad de entrega sin tecnicismos.
 */
export function formatShippingBadge(shipping: {
  readonly modality: DeliveryModality;
  readonly costType: ShippingCostType;
  readonly cost: string | number | null;
  readonly currency?: string;
  readonly estimationMethod?: string | null;
}): ShippingBadgeDisplay {
  const currency = shipping.currency ?? "ARS";
  const isPickup = shipping.modality === "retiro_en_local";

  if (shipping.costType === "envio_gratis_confirmado") {
    return {
      label: isPickup ? "Retiro gratis" : "Envío gratis",
      tone: "ok",
    };
  }

  if (shipping.costType === "tarifa_publicada") {
    const num = shipping.cost !== null ? Number(shipping.cost) : NaN;
    if (Number.isFinite(num) && num === 0) {
      return {
        label: isPickup ? "Retiro gratis" : "Envío gratis",
        tone: "ok",
      };
    }
    const amount = formatArs(shipping.cost, currency);
    return {
      label: isPickup ? `Retiro ${amount}` : `Envío ${amount}`,
      tone: "neutral",
    };
  }

  if (shipping.costType === "estimacion_fundamentada") {
    const amount =
      shipping.cost !== null ? formatArs(shipping.cost, currency) : "a consultar";
    return {
      label: isPickup ? `Retiro aprox. ${amount}` : `Envío aprox. ${amount}`,
      tone: "warn",
      tooltip: shipping.estimationMethod
        ? `Cálculo estimado: ${shipping.estimationMethod}`
        : "Costo estimado",
    };
  }

  return {
    label: "Envío a consultar",
    tone: "neutral",
  };
}

export interface AvailabilityDisplay {
  readonly label: string;
  readonly tone: "ok" | "muted";
}

/**
 * Traduce el estado de stock. En tarjetas de búsqueda omite el estado incierto
 * para evitar ruido visual; en el desglose del optimizador muestra "Consultar stock".
 */
export function formatAvailabilityLabel(
  status: AvailabilityStatus,
  context: "card" | "optimizer" = "card"
): AvailabilityDisplay | null {
  if (status === "disponible") {
    return { label: "En stock", tone: "ok" };
  }
  if (status === "no_disponible") {
    return { label: "Sin stock", tone: "muted" };
  }
  if (context === "optimizer") {
    return { label: "Consultar stock", tone: "muted" };
  }
  return null;
}

/**
 * Devuelve el nombre del rubro del comercio o `null` cuando no está definido
 * (en cuyo caso la UI no renderiza ningún badge).
 */
export function formatEstablishmentType(
  effectiveType: string | null | undefined
): string | null {
  if (!effectiveType) return null;
  const trimmed = effectiveType.trim();
  if (!trimmed || trimmed.startsWith("__")) return null;
  const normalized = trimmed.toLowerCase();
  if (ESTABLISHMENT_LABELS[normalized]) {
    return ESTABLISHMENT_LABELS[normalized];
  }
  return trimmed
    .replace(/^especializado_/i, "")
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function formatBudgetModeLabel(mode: BudgetMode): string {
  switch (mode) {
    case "minimizar_gasto":
      return "Más barato";
    case "presupuesto_maximo":
      return "Tope máximo";
    case "presupuesto_objetivo":
      return "Gasto aproximado";
  }
}

export function formatFilterKeyLabel(
  filterKey: EmptySearchDiagnostic["filterKey"]
): string {
  switch (filterKey) {
    case "q":
      return "Texto buscado";
    case "merchantIds":
      return "Comercios elegidos";
    case "excludeMerchantIds":
      return "Comercios excluidos";
    case "establishmentTypes":
      return "Rubro";
    case "brands":
      return "Marcas";
    case "excludeBrands":
      return "Marcas excluidas";
    case "onlyOnSale":
      return "Bajaron de precio";
    case "onlyComparable":
      return "Comparables (2+ tiendas)";
    case "maxPrice":
      return "Precio máximo";
    case "location":
      return "Zona / distancia";
  }
}

export function formatMissingReason(
  reason: "sin_publicacion" | "no_disponible" | "fuera_de_filtro"
): string {
  switch (reason) {
    case "no_disponible":
      return "Sin stock";
    case "fuera_de_filtro":
      return "Fuera de tus filtros";
    case "sin_publicacion":
      return "No encontrado";
  }
}

export function formatBlockingDiagnostic(
  diag: BlockingDiagnostic,
  minCoveragePct: number,
  budgetAmountArs: number | null
): string {
  switch (diag.code) {
    case "min_coverage_not_met":
      return `Ningún comercio cubre el ${minCoveragePct}% de los productos de tu lista.`;
    case "budget_exceeded":
      return budgetAmountArs !== null
        ? `Las opciones disponibles superan tu tope de ${formatArs(budgetAmountArs)}.`
        : "Las opciones disponibles superan tu tope máximo.";
    case "no_available_stock":
      return "Los comercios encontrados no tienen stock para los productos de tu lista.";
    case "filters_too_restrictive":
      return "Tus filtros actuales dejaron afuera a todos los comercios.";
    case "no_matching_stores":
      return "No encontramos comercios que tengan los productos de tu lista.";
  }
}

export function formatDistanceKm(
  meters: number | null | undefined
): string | null {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return null;
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

function normalizePlacePart(value: string): string {
  const cleaned = decodeBasicEntities(value).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  const upper = cleaned.toUpperCase();
  if (upper === "CABA" || upper === "C.A.B.A." || upper === "CAPITAL FEDERAL") {
    return "CABA";
  }

  // Normalizar tanto todo-minúsculas ("munro") como todo-MAYÚSCULAS ("TOLOSA")
  const hasUpper = /[A-ZÁÉÍÓÚÜÑ]/.test(cleaned);
  const hasLower = /[a-záéíóúüñ]/.test(cleaned);
  if (hasUpper && hasLower && !isPredominantlyUppercase(cleaned)) {
    return cleaned;
  }

  return cleaned
    .split(" ")
    .map((word, idx) => {
      const wUpper = word.toUpperCase();
      if (PRESERVED_ACRONYMS.has(wUpper)) return wUpper;
      const wLower = word.toLowerCase();
      if (idx > 0 && LOWERCASE_WORDS.has(wLower)) return wLower;
      return capitalizeWord(word);
    })
    .join(" ");
}

/**
 * Capitaliza localidades y provincias que llegan en minúsculas o MAYÚSCULAS
 * (ej. "munro, Buenos Aires" -> "Munro, Buenos Aires", "TOLOSA, Buenos Aires" -> "Tolosa, Buenos Aires").
 */
export function formatLocalityName(
  locality: string | null | undefined,
  province?: string | null
): string | null {
  const loc = locality ? normalizePlacePart(locality) : "";
  const prov = province ? normalizePlacePart(province) : "";

  if (!loc && !prov) return null;
  if (!prov) return loc;
  if (!loc) return prov;
  if (loc.toLowerCase() === prov.toLowerCase()) return loc;
  return `${loc}, ${prov}`;
}

/**
 * Alias conveniente para capitalizar cadenas "localidad, Provincia" o localidad suelta.
 */
export function formatLocality(text: string | null | undefined): string | null {
  if (!text) return null;
  const parts = text
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) return formatLocalityName(parts[0]);
  return formatLocalityName(parts[0], parts.slice(1).join(", "));
}

export interface VolumeTierDisplay {
  readonly label: string;
  readonly hasDiscount: boolean;
}

/**
 * Calcula la etiqueta transparente con el precio total real de un bulto (`Bulto × N u: $ total`).
 */
export function formatVolumeTierTotalLabel(
  tier: {
    readonly minQuantity: number;
    readonly unitPrice: string | number;
  },
  currency = "ARS"
): string | null {
  const tierNum =
    typeof tier.unitPrice === "number" ? tier.unitPrice : Number(tier.unitPrice);
  if (!Number.isFinite(tierNum) || tier.minQuantity <= 1) return null;
  const bultoTotal = Math.round(tierNum * tier.minQuantity * 100) / 100;
  return `Bulto × ${tier.minQuantity} u: ${formatArs(bultoTotal, currency)}`;
}

/**
 * Muestra un bulto de forma honesta:
 * - Solo destaca el precio por volumen cuando es estrictamente menor al precio base.
 * - Si coincide con el precio base, muestra únicamente la presentación ("Bulto de 60 u.").
 */
export function formatVolumeTierBadge(
  tier: {
    readonly minQuantity: number;
    readonly maxQuantity: number | null;
    readonly unitPrice: string | number;
  },
  baseUnitPrice: string | number,
  currency = "ARS"
): VolumeTierDisplay {
  const baseNum = typeof baseUnitPrice === "number" ? baseUnitPrice : Number(baseUnitPrice);
  const tierNum = typeof tier.unitPrice === "number" ? tier.unitPrice : Number(tier.unitPrice);
  const hasDiscount =
    Number.isFinite(baseNum) &&
    Number.isFinite(tierNum) &&
    tierNum < baseNum - 0.005;

  if (hasDiscount) {
    const qtyPart = tier.maxQuantity
      ? `Llevando ${tier.minQuantity}–${tier.maxQuantity} u.`
      : `Llevando ${tier.minQuantity}+ u.`;
    return {
      label: `${qtyPart}: ${formatArs(tierNum, currency)} c/u`,
      hasDiscount: true,
    };
  }

  const bultoPart = tier.maxQuantity
    ? `Bulto de ${tier.minQuantity}–${tier.maxQuantity} u.`
    : `Bulto de ${tier.minQuantity} u.`;
  return {
    label: bultoPart,
    hasDiscount: false,
  };
}
