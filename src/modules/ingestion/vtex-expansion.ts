import { decodeHtmlEntities } from "./adapters/helpers";

export interface VtexTreeNode {
  readonly id: number;
  readonly name: string;
  readonly url?: string;
  readonly hasChildren?: boolean;
  readonly children?: readonly VtexTreeNode[];
}

export interface VtexExpansionTargetNode {
  readonly id: number;
  readonly name: string;
  readonly path: string;
  readonly idPath: readonly number[];
  readonly query: string;
  readonly tanda: "A" | "B";
  readonly priorityGroup: string;
  readonly priorityRank: number;
  readonly isLeaf: boolean;
  readonly children?: readonly VtexTreeNode[];
}

function normText(value: string): string {
  return decodeHtmlEntities(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normaliza títulos de VTEX antes de persistir:
 * - Decodifica entidades HTML y reemplaza NBSP.
 * - Quita espacios redundantes y puntos finales sueltos.
 * - Deduplica el bug frecuente de VTEX de títulos repetidos ("Producto X Producto X").
 * - Elimina sufijos de peso/volumen repetidos al final ("15 kg 15 kg", "1,5 Kg 1,5kg").
 */
/**
 * Normaliza `external_id` numérico de VTEX eliminando ceros a la izquierda
 * (ej. `"00276964"` -> `"276964"`) para evitar duplicados del mismo SKU.
 */
export function normalizeVtexExternalId(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return trimmed.replace(/^0+(?=\d)/, "");
  }
  return trimmed;
}

export function cleanVtexProductTitle(raw: string): string {
  let cleaned = decodeHtmlEntities(raw)
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Quitar puntos/comas sueltos al final sin romper unidades tipo "1.5 L"
  cleaned = cleaned.replace(/[\s,;:]+$/g, "").replace(/\.+$/g, "").trim();

  // Deduplicar títulos exactos repetidos ("Coca Cola 2.25 L Coca Cola 2.25 L")
  const tokens = cleaned.split(" ").filter(Boolean);
  if (tokens.length >= 4 && tokens.length % 2 === 0) {
    const half = tokens.length / 2;
    const firstHalf = tokens.slice(0, half).join(" ");
    const secondHalf = tokens.slice(half).join(" ");
    if (normText(firstHalf) === normText(secondHalf)) {
      cleaned = firstHalf;
    }
  } else {
    // También detectar repetición con separador "-" o "/" en el medio
    const dupMatch = cleaned.match(/^(.{6,}?)\s+[-–/|]\s+\1$/i);
    if (dupMatch) {
      cleaned = dupMatch[1].trim();
    }
  }

  // Deduplicar sufijos repetidos de peso/volumen al final ("15 kg 15 kg", "1,5 Kg 1,5kg", "500 g 500 g")
  cleaned = cleaned.replace(
    /(\b\d+(?:[.,]\d+)?\s*(?:kg|grs?|g|ml|cc|lts?|l|unid(?:ades)?|un|u)\b)\s+\1$/i,
    "$1"
  );
  // También cuando difiere solo el espacio entre número y unidad ("1,5 Kg 1,5kg" o "3kg 3 kg")
  const measureTail = cleaned.match(
    /^(.*?\b(\d+(?:[.,]\d+)?)\s*(kg|grs?|g|ml|cc|lts?|l))\s+(\d+(?:[.,]\d+)?)\s*(kg|grs?|g|ml|cc|lts?|l)$/i
  );
  if (measureTail) {
    const n1 = measureTail[2].replace(",", ".");
    const u1 = measureTail[3].toLowerCase().replace(/^grs?$/, "g").replace(/^lts?$/, "l");
    const n2 = measureTail[4].replace(",", ".");
    const u2 = measureTail[5].toLowerCase().replace(/^grs?$/, "g").replace(/^lts?$/, "l");
    if (n1 === n2 && u1 === u2) {
      cleaned = measureTail[1].trim();
    }
  }

  return cleaned.replace(/\.+$/g, "").trim();
}

const MULTIPACK_OR_BULK_REGEX =
  /\b(?:six\s*pack|sixpack|pack\s*x?\s*\d+|caja\s*x?\s*\d+|caja\s+cerrada|bulto|display|exhibidor|(?:x\s*)?(?:2|3|4|5|6|8|10|12|16|18|20|24|30|36|48)\s*(?:u|un|uni|unid(?:ades)?|latas?|bot(?:ellas?)?|paq(?:uetes?)?|rollos?|bricks?|sobres?)|x\s*(?:2|3|4|5)\b)\b/i;

/**
 * Detecta si un título corresponde explícitamente a un multipack, sixpack, display o caja cerrada.
 */
export function isMultipackOrBulkTitle(title: string): boolean {
  return MULTIPACK_OR_BULK_REGEX.test(title);
}

/**
 * Impide vincular bajo el mismo `product_id` (por EAN compartido) un multipack/caja/bulto
 * con una unidad suelta.
 */
export function hasPackUnitDivergence(titleA: string, titleB: string): boolean {
  return isMultipackOrBulkTitle(titleA) !== isMultipackOrBulkTitle(titleB);
}

/**
 * Verifica si un GTIN-14 corresponde de forma segura al mismo producto que un EAN-13
 * (núcleo `[1:13] === [0:12]`, precios compatibles `ratio <= 2x` y sin divergencia pack vs. unidad).
 */
export function areGtin14AndEan13Compatible(
  gtin14: string,
  ean13: string,
  priceA: number,
  priceB: number,
  titleA = "",
  titleB = ""
): boolean {
  const a = gtin14.replace(/\D/g, "");
  const b = ean13.replace(/\D/g, "");
  if (a.length !== 14 || b.length !== 13) return false;
  if (a.slice(1, 13) !== b.slice(0, 12)) return false;
  if (!Number.isFinite(priceA) || !Number.isFinite(priceB) || priceA <= 0 || priceB <= 0) {
    return false;
  }
  const ratio = Math.max(priceA, priceB) / Math.min(priceA, priceB);
  if (ratio > 2.0) return false;
  if (titleA && titleB && hasPackUnitDivergence(titleA, titleB)) return false;
  return true;
}

const EXCLUDED_CATEGORY_PATH_REGEX =
  /\b(?:electro|electrodomesticos|tecnologia|celulares|telefonia|televisores|smart tv|audio y video|informatica|computacion|notebooks|tablets|gaming|videojuegos|muebles|colchones|sommiers|indumentaria|ropa y calzado|calzado|zapatillas|neumaticos|cubiertas|baterias para auto|herramientas electricas|maquinas electricas|tabaqueria|cigarrillos|vapeadores|muebles de jardin|climatizacion|aires acondicionados|heladeras|lavarropas|secarropas|cocinas y hornos|calefones|termotanques|bicicletas|rodados|camping y pesca|ferreteria pesada|construccion|pintureria|fragancias importadas|perfumes importados|perfumeria selectiva|alta perfumeria|equipamiento veterinario|instrumental veterinario)\b/;

const EXCLUDED_TITLE_REGEX =
  /\b(?:heladera|lavarropas|secarropas|televisor|smart tv|aire acondicionado|microondas|notebook|laptop|celular|smartphone|tablet|colchon|sommier|neumatico|cubierta auto|bateria auto|bateria 12v|taladro|amoladora|sierra circular|bordeadora|cortadora de cesped|bicicleta|monopatin|cigarrillos?|tabaco|vapeador|vaper|pod descartable|papelillos?|sillon|mesa de jardin|silla de jardin|reposera|zapatillas?|botines?|borcegos?|campera|jean|pantalon|remera|buzo|balanza vet|uso veterinario|arenero autolimpiante)\b/;

const FARMAPLUS_EXCLUDED_PATH_REGEX =
  /\b(?:fragancias?|perfumes?|eau de parfum|eau de toilette|cofres?|maquillaje|make up|makeup|dermocosmetica|electrobelleza|electro)\b/;

export function isExcludedForStoreNode(
  storeKey: string,
  categoryPath: string
): boolean {
  if (isExcludedNonSupermarketVtexNode(categoryPath)) return true;
  if (storeKey === "farmaplus") {
    const n = normText(categoryPath);
    if (FARMAPLUS_EXCLUDED_PATH_REGEX.test(n)) return true;
  }
  return false;
}

export function isExcludedNonSupermarketVtexNode(
  categoryPath: string
): boolean {
  const n = normText(categoryPath);
  if (!n) return true;
  return EXCLUDED_CATEGORY_PATH_REGEX.test(n);
}

export function isExcludedNonSupermarketTitle(title: string): boolean {
  const n = normText(title);
  if (!n) return true;
  return EXCLUDED_TITLE_REGEX.test(n);
}

interface PriorityRule {
  readonly tanda: "A" | "B";
  readonly group: string;
  readonly rank: number;
  readonly regex: RegExp;
}

const PRIORITY_RULES: readonly PriorityRule[] = [
  // Tanda A — Góndolas hoy flacas o casi vacías (máxima prioridad)
  { tanda: "A", group: "huevos", rank: 1, regex: /\b(?:huevos?)\b/ },
  { tanda: "A", group: "cafe", rank: 2, regex: /\b(?:cafe|cafes|capsulas de cafe)\b/ },
  { tanda: "A", group: "papel-higienico", rank: 3, regex: /\b(?:papel higienico|papeles higienicos)\b/ },
  { tanda: "A", group: "higiene-intima", rank: 4, regex: /\b(?:proteccion femenina|higiene intima|toallitas femeninas|toallas femeninas|protectores diarios|tampones)\b/ },
  { tanda: "A", group: "pastas-frescas", rank: 5, regex: /\b(?:pastas frescas|tapas de empanada|tapas de tarta|tapas y pastas|ravioles|noquis|sorrentinos)\b/ },
  { tanda: "A", group: "quesos-y-fiambres", rank: 6, regex: /\b(?:quesos?|fiambres?|embutidos?|salchichas?|fiambreria|queseria)\b/ },
  { tanda: "A", group: "aceitunas-y-encurtidos", rank: 7, regex: /\b(?:aceitunas?|encurtidos?|pickles|pepinillos|alcaparras)\b/ },
  { tanda: "A", group: "mascotas", rank: 8, regex: /\b(?:mascotas?|perros?|gatos?|alimento balanceado|piedras sanitarias)\b/ },

  // Tanda B — Sectores más chicos primero, luego profundización core
  { tanda: "B", group: "papeles-y-descartables", rank: 10, regex: /\b(?:papeles|descartables|bolsas|rollos de cocina|servilletas|papel aluminio|film)\b/ },
  { tanda: "B", group: "bazar-y-hogar", rank: 11, regex: /\b(?:bazar|hogar|cocina y comedor|vajilla|utensilios|tuppers|hermeticos|organizacion|pilas|lamparas|libreria|jardineria)\b/ },
  { tanda: "B", group: "carniceria", rank: 12, regex: /\b(?:carniceria|carnes?|pollo|pollos?|polleria|cerdo|vacuna|pescaderia|pescados?|mariscos?|achuras?)\b/ },
  { tanda: "B", group: "verduleria", rank: 13, regex: /\b(?:verduleria|fruteria|frutas?|verduras?|hortalizas?|hierbas frescas)\b/ },
  { tanda: "B", group: "conservas", rank: 14, regex: /\b(?:conservas?|enlatados?|tomates?|atun|pescados en conserva)\b/ },
  { tanda: "B", group: "harinas", rank: 15, regex: /\b(?:harinas?|premezclas?|reposteria|para preparar|flanes?|gelatinas?|postres y flanes|polenta|pan rallado|rebozadores?)\b/ },
  { tanda: "B", group: "lacteos", rank: 16, regex: /\b(?:lacteos?|leches?|yogures?|mantecas?|cremas?|margarinas?|postres lacteos|bebidas vegetales)\b/ },
  { tanda: "B", group: "panaderia", rank: 17, regex: /\b(?:panaderia|pasteleria|panificados|pan lactal|pan de molde|tostadas|grisines|tortillas|fajitas|budines|facturas)\b/ },
  { tanda: "B", group: "bebidas-sin-alcohol", rank: 18, regex: /\b(?:aguas?|gaseosas?|jugos?|bebidas sin alcohol|isotonic|energizantes?)\b/ },
  { tanda: "B", group: "pastas-arroz-legumbres", rank: 19, regex: /\b(?:arroz|fideos?|pastas secas|legumbres?)\b/ },
  { tanda: "B", group: "congelados", rank: 20, regex: /\b(?:congelados?|helados?|hamburguesas|rebozados|papas fritas congeladas)\b/ },
  { tanda: "B", group: "almacen", rank: 21, regex: /\b(?:almacen|aceites?|vinagres?|aderezos?|mayonesa|condimentos?|especias?|sal|caldos?|sopas?|azucar|edulcorantes?|desayuno|merienda|yerba|te|infusiones|mermeladas?|dulce de leche|cereales?|galletitas?|snacks?|golosinas?|chocolates?|alfajores?|frutos secos)\b/ },
  { tanda: "B", group: "limpieza", rank: 22, regex: /\b(?:limpieza|lavado de ropa|lavavajillas?|detergentes?|lavandina|desinfectantes?|insecticidas?|aromatizantes?)\b/ },
  { tanda: "B", group: "bebidas-con-alcohol", rank: 23, regex: /\b(?:bebidas?|cervezas?|vinos?|aperitivos?|espumantes?|sidras?|destilados?)\b/ },
  { tanda: "B", group: "salud-e-higiene", rank: 24, regex: /\b(?:perfumeria|cuidado personal|higiene|cabello|shampoo|acondicionador|cuidado bucal|desodorantes?|jabones?|afeitado|depilacion|cuidado facial|proteccion solar|bebes?|panales?|toallitas humedas|suplementos?|farmacia)\b/ },
];

function matchPriorityRule(pathText: string): PriorityRule | null {
  const n = normText(pathText);
  for (const rule of PRIORITY_RULES) {
    if (rule.regex.test(n)) return rule;
  }
  return null;
}

export interface DiscoverVtexNodesOptions {
  readonly includeUnmatchedLeaves?: boolean;
  readonly storeKey?: string;
}

/**
 * Recorre el árbol `/api/catalog_system/pub/category/tree/4` (o `/3`) de una tienda VTEX,
 * descarta ramas fuera de supermercado y selecciona nodos hoja (o intermedios cuando no hay hijos)
 * ordenados por Tanda A (góndolas flacas) → Tanda B (sectores chicos → core).
 */
export function discoverVtexExpansionNodes(
  tree: readonly VtexTreeNode[],
  tandaFilter: "A" | "B" | "all" = "all",
  options: DiscoverVtexNodesOptions = {}
): VtexExpansionTargetNode[] {
  const byId = new Map<number, VtexExpansionTargetNode>();
  const includeUnmatchedLeaves = options.includeUnmatchedLeaves ?? false;
  const storeKey = options.storeKey ?? "";

  const visit = (
    node: VtexTreeNode,
    parentPath: string,
    parentIds: readonly number[]
  ): boolean => {
    const cleanName = decodeHtmlEntities(node.name ?? "").trim();
    if (!cleanName) return false;
    const currentPath = parentPath ? `${parentPath} > ${cleanName}` : cleanName;
    const currentIds = [...parentIds, node.id];

    if (
      storeKey
        ? isExcludedForStoreNode(storeKey, currentPath)
        : isExcludedNonSupermarketVtexNode(currentPath)
    ) {
      return false;
    }

    const children = Array.isArray(node.children) ? node.children : [];
    const hasChildren = children.length > 0;

    if (hasChildren) {
      let anyDescendantAdded = false;
      for (const child of children) {
        if (visit(child, currentPath, currentIds)) {
          anyDescendantAdded = true;
        }
      }
      // Si algún descendiente en cualquier profundidad (3-4+) fue agregado, NO encolar el nodo padre
      if (anyDescendantAdded) return true;
    }

    const rule = matchPriorityRule(currentPath);
    if (!rule && !includeUnmatchedLeaves) return false;
    const tanda = rule?.tanda ?? "B";
    if (tandaFilter !== "all" && tanda !== tandaFilter) return false;

    if (!byId.has(node.id)) {
      byId.set(node.id, {
        id: node.id,
        name: cleanName,
        path: currentPath,
        idPath: currentIds,
        query: `fq=C:/${currentIds.join("/")}/`,
        tanda,
        priorityGroup: rule?.group ?? "otros-supermercado",
        priorityRank: rule?.rank ?? 30,
        isLeaf: !hasChildren,
        ...(hasChildren ? { children } : {}),
      });
      return true;
    }
    return true;
  };

  for (const root of tree) {
    visit(root, "", []);
  }

  return [...byId.values()].sort((a, b) => {
    if (a.priorityRank !== b.priorityRank) return a.priorityRank - b.priorityRank;
    return a.path.localeCompare(b.path, "es-AR");
  });
}
