/**
 * Taxonomía cerrada de 19 sectores mutuamente excluyentes y 97 subcategorías reales
 * para el comparador 100% online (sin sector ambiguo «Almacén»).
 * Fuente única de verdad compartida entre backend (`GET /api/sectors`, `GET /api/search`),
 * clasificador IA/reglas (`ai-classifier.ts`, `backfill-sectors.ts`) y frontend (`SectorGrid`, `SubcategoryGrid`, `SearchWorkspace`).
 */

export interface CatalogSubcategoryDefinition {
  readonly slug: string;
  readonly label: string;
}

export interface CatalogSectorDefinition {
  readonly number: string;
  readonly slug: CatalogSectorSlug;
  readonly label: string;
  readonly iconPath: string;
  readonly subcategories: readonly CatalogSubcategoryDefinition[];
}

export const CATALOG_SECTORS = [
  {
    number: "01",
    slug: "harinas-y-reposteria",
    label: "Harinas y Repostería",
    iconPath: "/sectors/harinas-y-reposteria.svg",
    subcategories: [
      { slug: "harinas-y-premezclas", label: "Harinas y Premezclas" },
      { slug: "azucar-y-edulcorantes", label: "Azúcar y Edulcorantes" },
      { slug: "pan-rallado-y-rebozadores", label: "Pan Rallado y Rebozadores" },
      { slug: "reposteria-y-coberturas", label: "Repostería, Levaduras y Postres" },
    ],
  },
  {
    number: "02",
    slug: "bebidas-sin-alcohol",
    label: "Bebidas sin Alcohol",
    iconPath: "/sectors/bebidas-sin-alcohol.svg",
    subcategories: [
      { slug: "aguas", label: "Aguas" },
      { slug: "gaseosas", label: "Gaseosas" },
      { slug: "jugos-y-polvo", label: "Jugos y en Polvo" },
      { slug: "isotonicas-y-energizantes", label: "Isotónicas y Energizantes" },
      { slug: "aguas-saborizadas", label: "Aguas Saborizadas" },
    ],
  },
  {
    number: "03",
    slug: "bebidas-con-alcohol",
    label: "Bebidas con Alcohol",
    iconPath: "/sectors/bebidas-con-alcohol.svg",
    subcategories: [
      { slug: "vinos", label: "Vinos" },
      { slug: "cervezas", label: "Cervezas" },
      { slug: "aperitivos-y-fernet", label: "Aperitivos y Fernet" },
      { slug: "espumantes-y-sidras", label: "Espumantes y Sidras" },
      { slug: "destilados-y-licores", label: "Destilados y Licores" },
    ],
  },
  {
    number: "04",
    slug: "lacteos-y-huevos",
    label: "Lácteos y Huevos",
    iconPath: "/sectors/lacteos-y-huevos.svg",
    subcategories: [
      { slug: "leches", label: "Leches" },
      { slug: "bebidas-vegetales", label: "Bebidas Vegetales" },
      { slug: "yogures", label: "Yogures" },
      { slug: "manteca-crema-y-margarina", label: "Manteca, Crema y Margarina" },
      { slug: "huevos", label: "Huevos" },
      { slug: "postres-lacteos", label: "Postres Lácteos" },
    ],
  },
  {
    number: "05",
    slug: "quesos-y-fiambres",
    label: "Quesos y Fiambres",
    iconPath: "/sectors/quesos-y-fiambres.svg",
    subcategories: [
      { slug: "quesos-blandos-y-untables", label: "Quesos Blandos y Untables" },
      { slug: "quesos-semiduros-y-duros", label: "Quesos Semiduros y Duros" },
      { slug: "fiambres", label: "Fiambres y Embutidos" },
    ],
  },
  {
    number: "06",
    slug: "carniceria-y-polleria",
    label: "Carnicería y Pollería",
    iconPath: "/sectors/carniceria-y-polleria.svg",
    subcategories: [
      { slug: "carne-vacuna", label: "Carne Vacuna" },
      { slug: "pollo-y-aves", label: "Pollo y Aves" },
      { slug: "cerdo", label: "Cerdo" },
      { slug: "pescados-y-mariscos", label: "Pescados y Mariscos" },
    ],
  },
  {
    number: "07",
    slug: "verduleria-y-fruteria",
    label: "Verdulería y Frutería",
    iconPath: "/sectors/verduleria-y-fruteria.svg",
    subcategories: [
      { slug: "frutas", label: "Frutas" },
      { slug: "verduras-y-hortalizas", label: "Verduras y Hortalizas" },
      { slug: "hierbas-frescas", label: "Hierbas Frescas" },
      { slug: "ensaladas-listas", label: "Ensaladas Listas" },
    ],
  },
  {
    number: "08",
    slug: "panaderia-y-pasteleria",
    label: "Panadería y Pastelería",
    iconPath: "/sectors/panaderia-y-pasteleria.svg",
    subcategories: [
      { slug: "pan-de-molde-y-lactal", label: "Pan de Molde y Lactal" },
      { slug: "pan-fresco", label: "Pan Fresco" },
      { slug: "tortas-y-budines", label: "Tortas y Budines" },
      { slug: "tostadas-y-grisines", label: "Tostadas y Grisines" },
    ],
  },
  {
    number: "09",
    slug: "congelados",
    label: "Congelados",
    iconPath: "/sectors/congelados.svg",
    subcategories: [
      { slug: "hamburguesas-y-rebozados", label: "Hamburguesas y Rebozados" },
      { slug: "papas-y-vegetales", label: "Papas y Vegetales" },
      { slug: "pizzas-y-comidas", label: "Pizzas y Comidas" },
      { slug: "helados-y-postres", label: "Helados y Postres" },
    ],
  },
  {
    number: "10",
    slug: "desayuno-y-merienda",
    label: "Desayuno y Merienda",
    iconPath: "/sectors/desayuno-y-merienda.svg",
    subcategories: [
      { slug: "yerba-mate", label: "Yerba Mate" },
      { slug: "cafe", label: "Café" },
      { slug: "te-e-infusiones", label: "Té e Infusiones" },
      { slug: "cacao-y-chocolatadas", label: "Cacao y Chocolatadas" },
      { slug: "mermeladas-miel-y-dulce", label: "Mermeladas, Miel y Dulce" },
      { slug: "cereales-avena-y-granolas", label: "Cereales, Avena y Granolas" },
    ],
  },
  {
    number: "11",
    slug: "galletitas-y-snacks",
    label: "Galletitas y Snacks",
    iconPath: "/sectors/galletitas-y-snacks.svg",
    subcategories: [
      { slug: "galletitas-dulces", label: "Galletitas Dulces" },
      { slug: "crackers-y-saladas", label: "Crackers y Saladas" },
      { slug: "alfajores-y-obleas", label: "Alfajores y Obleas" },
      { slug: "chocolates-y-golosinas", label: "Chocolates y Golosinas" },
      { slug: "barras-de-cereal", label: "Barras de Cereal" },
      { slug: "snacks-salados", label: "Snacks Salados" },
      { slug: "frutos-secos-y-mix", label: "Frutos Secos y Mix" },
    ],
  },
  {
    number: "12",
    slug: "pastas-arroz-y-legumbres",
    label: "Pastas, Arroz y Legumbres",
    iconPath: "/sectors/pastas-arroz-y-legumbres.svg",
    subcategories: [
      { slug: "fideos-secos", label: "Fideos Secos" },
      { slug: "pastas-frescas-y-tapas", label: "Pastas Frescas y Tapas" },
      { slug: "arroz", label: "Arroz" },
      { slug: "legumbres-secas", label: "Legumbres y Semillas" },
      { slug: "polenta-y-semola", label: "Polenta y Sémola" },
    ],
  },
  {
    number: "13",
    slug: "aceites-y-condimentos",
    label: "Aceites y Condimentos",
    iconPath: "/sectors/aceites-y-condimentos.svg",
    subcategories: [
      { slug: "aceites", label: "Aceites" },
      { slug: "vinagres-y-acetos", label: "Vinagres y Acetos" },
      { slug: "mayonesa-ketchup-y-mostaza", label: "Mayonesa, Ketchup y Mostaza" },
      { slug: "salsas-y-aderezos", label: "Salsas y Aderezos" },
      { slug: "especias-y-condimentos", label: "Sal y Especias" },
      { slug: "caldos-y-sopas", label: "Caldos y Sopas" },
    ],
  },
  {
    number: "14",
    slug: "conservas-y-enlatados",
    label: "Conservas y Enlatados",
    iconPath: "/sectors/conservas-y-enlatados.svg",
    subcategories: [
      { slug: "tomate-y-pure", label: "Tomate y Puré" },
      { slug: "atun-y-pescados", label: "Atún y Pescados" },
      { slug: "verduras-en-conserva", label: "Frutas, Verduras y Legumbres en Conserva" },
      { slug: "aceitunas-y-encurtidos", label: "Aceitunas y Encurtidos" },
    ],
  },
  {
    number: "15",
    slug: "limpieza-del-hogar",
    label: "Limpieza del Hogar",
    iconPath: "/sectors/limpieza-del-hogar.svg",
    subcategories: [
      { slug: "lavado-de-ropa", label: "Lavado de Ropa" },
      { slug: "lavavajillas-y-detergentes", label: "Lavavajillas y Detergentes" },
      { slug: "lavandina-y-desinfectantes", label: "Lavandina y Desinfectantes" },
      { slug: "pisos-y-superficies", label: "Pisos y Superficies" },
      { slug: "esponjas-trapos-y-cepillos", label: "Esponjas, Trapos y Cepillos" },
      { slug: "insecticidas-y-aromatizantes", label: "Insecticidas y Aromatizantes" },
    ],
  },
  {
    number: "16",
    slug: "salud-e-higiene",
    label: "Salud e Higiene",
    iconPath: "/sectors/salud-e-higiene.svg",
    subcategories: [
      { slug: "cabello", label: "Cabello" },
      { slug: "higiene-corporal-y-jabones", label: "Higiene Corporal y Jabones" },
      { slug: "desodorantes", label: "Desodorantes" },
      { slug: "cuidado-bucal", label: "Cuidado Bucal" },
      { slug: "cuidado-facial-y-solar", label: "Cuidado Facial y Solar" },
      { slug: "higiene-intima", label: "Higiene Íntima" },
      { slug: "afeitado-y-depilacion", label: "Afeitado y Depilación" },
      { slug: "panales", label: "Pañales" },
      { slug: "alimentacion-y-formulas", label: "Alimentación Infantil y Fórmulas" },
      { slug: "higiene-y-cuidado-bebe", label: "Higiene y Cuidado Bebé" },
      { slug: "suplementos-y-fitness", label: "Suplementos, Proteínas y Dietética" },
    ],
  },
  {
    number: "17",
    slug: "mascotas",
    label: "Mascotas",
    iconPath: "/sectors/mascotas.svg",
    subcategories: [
      { slug: "alimento-perro", label: "Alimento Perro" },
      { slug: "alimento-gato", label: "Alimento Gato" },
      { slug: "snacks-y-premios", label: "Snacks y Premios" },
      { slug: "accesorios-mascotas", label: "Accesorios e Higiene" },
    ],
  },
  {
    number: "18",
    slug: "bazar-y-hogar",
    label: "Bazar y Hogar",
    iconPath: "/sectors/bazar-y-hogar.svg",
    subcategories: [
      { slug: "cocina-y-utensilios", label: "Cocina y Vajilla" },
      { slug: "organizacion-y-hogar", label: "Hogar y Parrilla" },
      { slug: "juguetes-y-tiempo-libre", label: "Tiempo Libre y Varios" },
      { slug: "automotor-y-ferreteria", label: "Automotor y Ferretería" },
      { slug: "jardin-y-fertilizantes", label: "Jardín y Plantas" },
    ],
  },
  {
    number: "19",
    slug: "descartables-y-embalaje",
    label: "Papeles y Descartables",
    iconPath: "/sectors/descartables-y-embalaje.svg",
    subcategories: [
      { slug: "rollos-de-cocina-y-servilletas", label: "Rollos de Cocina y Servilletas" },
      { slug: "bolsas", label: "Bolsas" },
      { slug: "papel-higienico", label: "Papel Higiénico" },
      { slug: "papel-aluminio-y-film", label: "Film, Aluminio y Descartables" },
    ],
  },
] as const;

export type CatalogSectorSlug = (typeof CATALOG_SECTORS)[number]["slug"];
export type ClassificationSource = "manual" | "ai" | "rule";

export interface SectorClassificationResult {
  readonly sector: CatalogSectorSlug | null;
  readonly subcategory: string | null;
}

const SECTOR_BY_SLUG = new Map<string, CatalogSectorDefinition>(
  CATALOG_SECTORS.map((s) => [s.slug, s])
);

const SUBCATEGORY_MAP_BY_SECTOR = new Map<
  CatalogSectorSlug,
  Map<string, CatalogSubcategoryDefinition>
>(
  CATALOG_SECTORS.map((s) => [
    s.slug,
    new Map(s.subcategories.map((sub) => [sub.slug, sub])),
  ])
);

export const SECTOR_SLUG_ALIASES: Readonly<Record<string, CatalogSectorSlug>> = {
  "perfumeria-y-aseo": "salud-e-higiene",
  "bebes-y-panales": "salud-e-higiene",
};

export function isValidSectorSlug(
  value: string | null | undefined
): value is CatalogSectorSlug {
  if (!value) return false;
  return SECTOR_BY_SLUG.has(value.trim().toLowerCase());
}

/**
 * Resuelve un slug de sector canónico o alias histórico (`perfumeria-y-aseo`, `bebes-y-panales`)
 * hacia su `CatalogSectorSlug` vigente, o `null` si no existe.
 */
export function resolveSectorSlugAlias(
  value: string | null | undefined
): CatalogSectorSlug | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (SECTOR_BY_SLUG.has(normalized)) {
    return normalized as CatalogSectorSlug;
  }
  return SECTOR_SLUG_ALIASES[normalized] ?? null;
}

export function getSectorBySlug(
  slug: string | null | undefined
): CatalogSectorDefinition | null {
  if (!slug) return null;
  return SECTOR_BY_SLUG.get(slug.trim().toLowerCase()) ?? null;
}

export function isValidSubcategoryForSector(
  sectorSlug: string | null | undefined,
  subcategorySlug: string | null | undefined
): boolean {
  if (!isValidSectorSlug(sectorSlug) || !subcategorySlug) return false;
  const subMap = SUBCATEGORY_MAP_BY_SECTOR.get(sectorSlug);
  return Boolean(subMap?.has(subcategorySlug.trim().toLowerCase()));
}

export function getSubcategoryBySlug(
  sectorSlug: string | null | undefined,
  subcategorySlug: string | null | undefined
): CatalogSubcategoryDefinition | null {
  if (!isValidSectorSlug(sectorSlug) || !subcategorySlug) return null;
  return (
    SUBCATEGORY_MAP_BY_SECTOR.get(sectorSlug)?.get(
      subcategorySlug.trim().toLowerCase()
    ) ?? null
  );
}

export interface SectorClassificationInput {
  readonly title: string;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly rawCategories?: readonly string[] | null;
  readonly merchantName?: string | null;
}

function norm(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const EXCLUDED_NON_GROCERY_REGEX =
  /\b(?:tabaco|cigarrillos?|papelillos?|blunt|encendedor(?:es)?|clipper|papel ocb|papel smoking|papel stamps|papel zeus|papel gizeh|papel celulosa|papel de arroz zeus|bandeja 3rayos|picador|grinder|pipa|bong|filtros? gizeh|filtros? ocb|filtros? slim|filtros? regulares|anafe|heladera|lavarropas|secarropas|televisor|smart tv|microondas|aire acondicionado|notebook|celular|smartphone|colchon|sommier|neumatico|bordeadora|taladro|amoladora|bicicleta|balanza vet|uso veterinario|arenero autolimpiante)\b/;

const SUPPLEMENTS_FITNESS_REGEX =
  /\b(?:proteina|proteinas|whey|whey protein|star nutrition|ena sport|ena proteina|ampk|natier|natufarma|organikal|tintura madre|levadura de cerveza|barra proteica|barras proteicas|barrita proteica|suplemento dietario|multivitaminico|colageno|triptofano|creatina|bcaa|glutamina|pre entreno|pre workout|omega 3|espirulina|spirulina|clorofila|vitamina c comprimidos|vitamina d comprimidos|magnesio comprimidos|capsulas de magnesio|extracto liquido)\b/;

const GARDEN_FERTILIZER_REGEX =
  /\b(?:fertilizante|tierra fertil|sustrato|compost|humus de lombriz|harina de hueso|maceta|macetero|semillas cesped|abono|regadera|manguera de riego|pala de jardin|rastrillo|tijera de podar|jardineria)\b/;

const AUTO_HARDWARE_REGEX =
  /\b(?:aceite lubricante|aceite de motor|aceite motor|lubricante motor|15w 40|10w 40|5w 30|5w 40|20w 50|aditivo|refrigerante|liquido de frenos|agua desmineralizada|agua destilada|silicona en aerosol|silicona tablero|revividor|cera para auto|shampoo para auto|linga|cinta aisladora|cinta teflon|destornillador|pinza|martillo|llave inglesa|candado|precinto|pegamento instantaneo|la gotita|poxipol|poxiran|suprabond|wd 40|ferreteria|automotor)\b/;

const BOOKS_STATIONERY_REGEX =
  /\b(?:libro|libros|cuaderno|cuadernos|lapicera|boligrafo|marcador|resaltador|lapiz|lapices|sacapuntas|goma de borrar|carpeta escolar|repuesto escolar|block de hojas|hojas a4|resma|tijera escolar|plasticola|adhesivo escolar|corrector|regla escolar|cartuchera|agenda|post it|libreria)\b/;

const TOYS_LEISURE_REGEX =
  /\b(?:juguete|juguetes|muneca|muneco|peluche|rompecabezas|puzzle|juego de mesa|naipes|cartas espanolas|cartas poker|pelota|inflable|flotador|mancuerna|pesa|pesas|colchoneta yoga|mat yoga|banda elastica|soga de saltar|set infantil|masa para modelar|play doh|plastilina|autito|bloques para armar|lego)\b/;

const APPAREL_TEXTILE_REGEX =
  /\b(?:remera|pantalon|short|buzo|campera|medias|soquetes|calzoncillo|boxer|bombacha|corpino|corpinos|pijama|zapatillas?|ojotas?|chinelas?|pantuflas?|toalla de bano|toallon|sabana|sabanas|funda de almohada|almohada|frazada|acolchado|repasador|delantal|mantel|cortina de bano|indumentaria)\b/;

const FOOD_CATEGORY_HINT_REGEX =
  /\b(?:almacen|harinas?|despensa|dietetica|bebidas?|lacteos?|quesos?|fiambres?|pastas?|arroz|golosinas?|galletitas?|snacks?|panaderia|congelados?|carniceria|verduleria|frutas?|verduras?|conservas?|aderezos?|desayuno|merienda|infusiones|yerbas?|reposteria|kiosco)\b/;

const PET_STORE_REGEX = /\b(?:puppis|nutrican|timoteo pet|pet shop|petshop)\b/;
const PET_REGEX =
  /\b(?:perro|perros|gato|gatos|cachorro|cachorros|adulto razas|raza pequena|raza mediana|raza grande|pipeta|piedras sanitarias|alimento balanceado|alimento seco|alimento humedo|snack dental|dentastix|whiskas|pedigree|royal canin|pro plan|dog chow|cat chow|fawna|eukanuba|iams|sabrositos|vitalcan|excellent gato|excellent perro|pouch perro|pouch gato|alimento adulto carne|alimento para gato|alimento para perro|collares? perro|correa perro|correa ajuste|arena sanitaria|rascador|dogui|old prince)\b/;

const BABY_HYGIENE_BRANDS_REGEX =
  /\b(?:baby dove|dove baby|johnsons? baby|johnson s baby|dermaglos bebes?|huggies (?:jabon|shampoo|toallitas)|oleo calcareo|aceite para bebe|aceite bebe|shampoo bebe|colonia bebe|jabon bebe|crema bebe|toallitas? humedas|toallitas? bebe)\b/;

const BABY_REGEX =
  /\b(?:panal|panales|bebe|bebes|mamadera|chupete|toallitas humedas|toallitas bebe|leche infantil|formula infantil|formula hipoalergenica|leche hipoalergenica|neocate|nutrilon|sancor bebe|enfabebe|pampers|huggies|babysec|estrella baby|oleo calcareo|aceite para bebe|aceite bebe|mordillo|biberon|papilla|goodnites|baby dove|dove baby|johnsons? baby|johnson s baby|dermaglos bebes?)\b/;

const MEDICINAL_ALCOHOL_REGEX =
  /\b(?:alcohol en gel|alcohol etilico|alcohol 70|alcohol 96|alcohol medicinal|alcohol rectificado|alcohol puro|alcohol boricado|alcohol fino)\b/;

const ALCOHOL_REGEX =
  /\b(?:vino|vinos|cerveza|cervezas|whisky|whiskey|gin|fernet|vodka|espumante|champagne|chandon|aperitivo|sidra|licor|malbec|cabernet|chardonnay|torrontes|sauvignon|merlot|syrah|pinot|vino rose|rose 750|vermouth|vermut|campari|gancia|ron|tequila|birra|frizze|smirnoff|branca|quilmes|brahma|heineken|stella artois|andes origen|cerveza patagonia|cerveza corona|aperol|cynar|carpano|absolut|johnnie walker|baileys|amargo obrero)\b/;

const DISPOSABLES_REGEX =
  /\b(?:papel higienico|servilletas?|rollo de cocina|rollo cocina|papel de cocina|papel cocina|papel aluminio|papel manteca|film adherente|film pvc|bolsas? de residuos?|bolsas? residuos?|bolsa consorcio|bolsa arranque|vasos? descartables?|platos? descartables?|cubiertos? descartables?|bandejas? descartables?|cinta de embalar|cinta embalar|escarbadientes|palillos|sorbetes?|guantes descartables?|filtros? de cafe|filtro de cafe)\b/;

const PERSONAL_CARE_EXPLICIT_REGEX =
  /\b(?:copa menstrual|toallas? femeninas?|toallitas? femeninas?|protector(?:es)? diarios?|tampon(?:es)?|panales? para adultos?|plenitud|pasta dental|crema dental|gel dental|dentifrico|cepillo dental|enjuague bucal|hilo dental|shampoo|champu|acondicionador|crema de enjuague|mascara capilar|tratamiento capilar|enjuague capilar|mascarilla facial|crema facial|crema corporal|crema hidratante|crema nutritiva|crema antiage|crema para manos|crema manos|crema de manos|crema de afeitar|crema depilatoria|crema hialuro|protector solar|bronceador|leche corporal|leche limpiadora|leche desmaquillante|leche reafirmante|leche ultra reafirmante|leche solar|leche hidratante|aceite corporal|aceite bronceador|aceite esencial|aceite capilar|aceite para cabello|aceite para barba|aceite de jojoba|aceite de rosa mosqueta|aceite de ricino|sales? de bano|sal de bano|esponja de bano|esponja vegetal|esponja corporal|esponja exfoliante|esponja marina|jabon de tocador|jabon tocador|jabon liquido manos|jabon liquido para manos|jabon para manos|jabon liquido corporal|jabon corporal|jabon de glicerina|jabon glicerina|jabon bicarbonato|jabon de bicarbonato|jabon con bicarbonato|jabon cremoso|jabon facial|jabon antibacterial|gel de ducha|desodorante corporal|desodorante aerosol|desodorante roll on|desodorante barra|antitranspirante|agua micelar|desmaquillante|quitaesmalte|esmalte de unas|prestobarba|maquina de afeitar|espuma de afeitar|after shave|algodon|hisopos?|cotonetes?|repelente|perfume|colonia|body splash|serum facial|balsamo labial|talco|higiene personal|cosmetica)\b/;

const CLEANING_REGEX =
  /\b(?:lavandina|detergente|lavavajilla|jabon liquido para ropa|jabon liquido ropa|jabon para la ropa|jabon en polvo|jabon polvo|jabon ropa|jabon blanco|jabon en pan|jabon pan|jabon platos|jabon baja espuma|jabon para diluir|suavizante|quitamanchas|desinfectante|limpiador|limpiavidrios|desodorante de ambiente|desodorante ambiente|aerosol ambiente|aromatizante|glade|insecticida|espiral|tableta mosquito|raid|lysoform|ayudin|procenex|poett|cif|magistral|skip|ariel|downy|vivere|comfort|blem|esponja de cocina|esponja cocina|esponja de acero|esponja acero|esponja fibra|esponja doble uso|esponja abrasiva|esponja limpieza|esponja|escoba|secador de piso|trapo de piso|trapo piso|rejilla|balde|mopa|lustramuebles|cera para piso|destapacanerias|pastilla inodoro|canasta inodoro|guantes de limpieza|virulana|lana de acero|desengrasante|antisarro|cloro)\b/;

const PERSONAL_CARE_SOAP_AND_DEO_REGEX =
  /\b(?:jabon liq|jabon liquido|jabon en barra|jabon barra|desodorante)\b/;

const PERSONAL_CARE_SUPPLEMENTS_REGEX =
  /\b(?:suplemento dietario|multivitaminico|colageno|triptofano|creatina|tintura madre|extracto liquido|vitamina c comprimidos|vitamina d comprimidos|magnesio comprimidos|capsulas de magnesio)\b/;

const DAIRY_DESSERT_REGEX =
  /\b(?:danette|serenito|shimmy|sandy|postre lacteo|arroz con leche)\b/;
const DAIRY_DESSERT_GENERIC_REGEX = /\b(?:postre|flan)\b/;
const DAIRY_DESSERT_BRAND_REGEX =
  /\b(?:la serenisima|ser|ilolay|tregar|milkaut|esnaola|sancor|danone|casanto|conaprole|lacteo|refrigerad)\b/;
const NOT_DAIRY_DESSERT_REGEX =
  /\b(?:en polvo|para preparar|morixe|en caja|caja|en sobre|sobre|pqx\d+g|(?:10|12|15|16|20|25|30|35|40|45|50|60|65|70|75|80)\s*(?:g|gr|grs)|royal|exquisita|ravanna|godet|aguila|gusteau|bon o bon|mantecol|nucrem|georgalos|marroc|bizcochuelo|gelatina|premezcla|torta|molde|alfajor|galletit|helado|palito helado|bombon helado|caramelo|chicle|turron|taza|vaso|bowl|cuchara|cuchillo|tenedor|plato|fuente)\b/;

const PLANT_BASED_MILK_REGEX =
  /\b(?:bebida vegetal|leche vegetal|notmilk|not milk|leche de almendras?|leche de avena|leche de coco|leche de soja|leche de arroz|leche de nuez|leche de castanas?|bebida de almendras?|bebida de avena|bebida de coco|bebida de soja|bebida de arroz|bebida de nuez|bebida a base de almendras?|bebida a base de avena|bebida a base de soja|bebida a base de coco)\b/;
const PLANT_BASED_MILK_BRAND_REGEX =
  /\b(?:silk|ades|la serenisima|vrink|cocoon|pampa vida|tratenfu|bida)\b/;
const PLANT_BASED_MILK_BASE_REGEX = /\b(?:almendras?|soja|avena|coco|vegetal)\b/;
const NOT_PLANT_BASED_MILK_REGEX =
  /\b(?:jabon|shampoo|champu|acondicionador|crema corporal|crema facial|crema manos|protector solar|desodorante|locion|serum|aceite corporal|aceite de coco|aceite vegetal|alfajor|galletit|cereal|granola|barra|turron|bombon|tableta|jugo de|naranja|manzana|durazno|anana|multifruta|pomelo|pera)\b/;

const POLENTA_SEMOLA_REGEX = /\b(?:polenta|semola|semolin|prestopronta|presto pronta|presta pronta)\b/;
const NOT_POLENTA_SEMOLA_REGEX =
  /\b(?:fideos?|spaghetti|tallarin|tallarines|mostachol|tirabuzon|penne|rigatoni|fusilli|macarron|municion|dedalito|cabello de angel|pasta|premezcla|chipa|torta|bizcochuelo|panqueque|brownie)\b/;

const TOMATO_SAUCE_PUREE_REGEX =
  /\b(?:pure de tomate|tomate triturado|tomate cubeteado|tomate perita|extracto de tomate|pulpa de tomate|passata|salsa de tomate|salsa lista|salsa fileto|salsa filetto|filetto|salsa pomarola|pomarola|salsa bolognesa|salsa bolonesa|salsa portuguesa|salsa tuco|tuco|salsa pizza|salsa para pizza|salsa para pastas?)\b/;
const NOT_TOMATO_SAUCE_REGEX =
  /\b(?:fid|fideos?|spaghetti|tallarin|tallarines|ravioles|sorrentinos|noquis|gnocchi|lasagna|canelones|pizza congelada|empanadas?|caldo|sopa|ketchup|barbacoa|golf|salsa de soja|salsa soja)\b/;

const FROZEN_REGEX =
  /\b(?:congelado|congelada|congelados|helado|helados|palito helado|bombon helado|papa noisette|papas prefritas|papas baston|patitas de pollo|nuggets|medallones?|hamburguesas?|paty|pizzas? congeladas?|lasagnas? congeladas?|lasanas? congeladas?|tartas? congeladas?|empanadas? congeladas?|vegetales congelados|arandanos congelados|frutillas congeladas|frambuesas congeladas|milanesas? de soja|milanesas? veggie|bocaditos de pollo|hielo)\b/;

const FLOUR_BAKING_REGEX =
  /\b(?:harina|harinas|premezcla|almidon|maicena|fecula|azucar|mascabo|edulcorante|stevia|pan rallado|rebozador|rebozadores|empanizador|empanizadores|panko|levadura|polvo para hornear|bicarbonato|esencia de vainilla|coco rallado|cobertura de chocolate|chocolate para taza|chocolate aguila|dulce de reposteria|gelatina|flan en polvo|flan en sobre|flan.*(?:caja|sobre|pqx\d+g|\b(?:10|12|15|16|20|25|30|35|40|45|50|60|65|70|75|80)\s*(?:g|gr|grs)\b)|postre en polvo|bizcochuelo en polvo|mousse en polvo|reposteria)\b/;
const NOT_FLOUR_BAKING_REGEX =
  /\b(?:tubitos?|galletit|galletas?|talitas?|snack|fideos?|spaghetti|aceite en aerosol|rocio vegetal|harina de hueso|azucarera|molde|moldes)\b/;

const OILS_CONDIMENTS_REGEX =
  /\b(?:aceite en aerosol|rocio vegetal|aceite de girasol|aceite de oliva|aceite de maiz|aceite de coco|aceite mezcla|aceite canola|aceite alto oleico|aceite virgen|aceite extra virgen|aceite vegetal|aceite comestible|aceite|vinagre|aceto|mayonesa|ketchup|mostaza|salsa golf|salsa barbacoa|salsa de soja|salsa soja|salsa tabasco|salsa picante|salsa teriyaki|salsa cesar|aderezo|chimichurri|alioli|tahini|hummus|pesto|jugo de limon|ac cocinero|ac natura|sal fina|sal gruesa|sal marina|sal rosada|sal entre|sal|especias?|condimento|pimienta|pimenton|oregano|comino|curcuma|curry|aji molido|nuez moscada|canela|clavo de olor|laurel|romero|tomillo|eneldo|bayas de enebro|caldo|sopa)\b/;

const CHEESE_DELI_REGEX =
  /\b(?:queso|quesos|muzzarella|mozzarella|port salut|por salut|tybo|dambo|reggianito|sardo|parmesano|roquefort|provolone|cheddar|queso untable|finlandia|casancrem|mendicrim|philadelphia|jamon cocido|jamon crudo|salame|mortadela|paleta cocida|lomo ahumado|panceta|bondiola|longaniza|chorizo seco|cantimpalo|salchicha|salchichas|pate|picadillo|fiambre|fetas de queso|queso rallado|queso crema)\b/;
const NOT_CHEESE_DELI_REGEX =
  /\b(?:sabor queso|sabor jamon|sabor panceta|paleta vacuna|paleta de cerdo|bondiola fresca|bondiola de cerdo|tubitos?|3d|cheetos|doritos|lays|pringles|galletit|snack|snacks|papas fritas|chizito|palito|arrocita|crisp|nachos|talitas?|keto|harina)\b/;

const DAIRY_EGGS_REGEX =
  /\b(?:leche entera|leche descremada|leche semi descremada|leche parcialmente|leche chocolatada|leche en polvo|leche condensada|leche evaporada|leche larga vida|leche fresca|leche sin lactosa|leche uat|leche liviana|leche protein|leche la serenisima|bebida lactea|bebida de almendras?|bebida de avena|bebida de coco|bebida de soja|bebida de nuez|bebida vegetal|yogur|yogurt|yogurisimo|crema de leche|crema para batir|crema chantilly|manteca|margarina|ricota|ricotta|postre lacteo|serenito|danette|danonino|actimel|huevos?|maple|clara de huevo)\b/;

const MEAT_POULTRY_REGEX =
  /\b(?:pollo fresco|pollo entero|pollo trozado|pollo sin menudos|pechuga de pollo|pechuga|pata muslo|pata de pollo|muslo de pollo|alitas? de pollo|suprema de pollo|suprema|milanesa de pollo|milanesa de carne|milanesa de nalga|milanesa de peceto|milanesa de bola de lomo|milanesa de cuadrada|carne vacuna|carne picada|asado|tira de asado|tapa de asado|tapa de nalga|vacio|bife|bife ancho|bife angosto|bife de chorizo|ojo de bife|churrasco|nalga|bola de lomo|cuadrada|peceto|cuadril|colita de cuadril|paleta vacuna|roast beef|osobuco|matambre|entrana|falda|marucha|lomo vacuno|bondiola de cerdo|carre de cerdo|pechito de cerdo|costilla de cerdo|costillita de cerdo|solomillo de cerdo|matambrito|paleta de cerdo|chorizo fresco|chorizo criollo|chorizo bombon|chorizo puro cerdo|chorizo mezcla|morcilla|chinchulin|molleja|mondongo|higado|rinon|lengua vacuna|filet de merluza|merluza|salmon rosado|salmon|trucha|pejerrey|kanikama|lenguado|abadejo|gatuzo|langostinos?|camarones?|calamar|pescado fresco)\b/;

const NOT_SUPPLEMENTS_COMMON_FOOD_OR_COSMETIC_REGEX =
  /\b(?:shampoo|champu|acondicionador|crema de enjuague|mascara capilar|tratamiento capilar|crema facial|crema corporal|serum|fideos?|spaghetti|tallarin|pasta|arroz|yogur|yogurt|leche|queso|quesos|zafran|galletit|pan lactal|pan de molde)\b/;

const CANNED_FISH_REGEX =
  /\b(?:atun|caballa|sardina|sardinas|jurel|anchoas?|mejillones?|berberechos?)\b/;

const CANNED_REGEX =
  /\b(?:atun|caballa|sardina|sardinas|jurel|anchoas?|mejillones?|berberechos?|duraznos? en almibar|duraznos? en mitades|duraznos? mitades|peras? en almibar|peras? en mitades|anana en rodajas|anana en almibar|frutas? en almibar|coctel de frutas|ensalada de frutas en lata|copa de oro|arvejas|choclo en lata|choclo cremoso|choclo amarillo|lentejas en lata|garbanzos en lata|porotos en lata|remolacha en lata|remolacha en conserva|jardinera|pure de tomate|tomate triturado|tomate cubeteado|tomate perita|extracto de tomate|pulpa de tomate|passata|salsa de tomate|salsa lista|salsa fileto|salsa filetto|filetto|salsa pomarola|pomarola|salsa bolognesa|salsa bolonesa|salsa portuguesa|salsa tuco|tuco|aceitunas?|pickles|pepinillos|alcaparras|palmitos|champinones?|morron(?:es)? en conserva|berenjenas? en escabeche|escabeche|conserva|enlatado)\b/;

const SNACKS_COOKIES_REGEX =
  /\b(?:galletitas?|galletas? de arroz|barras? de arroz|barras? arroz|cookie|cookies|bizcochos?|don satur|oreo|pepitos|chocolinas|sonrisas|opera|rumba|melba|lincoln|criollitas|traviata|kesitas|club social|cerealitas|okebon|talitas|snack|snacks|tubitos? de harina|3d mega|papas fritas|lays|pringles|doritos|cheetos|chizitos|palitos salados|nachos|mani|castanas|almendras|nueces|pistachos|avellanas|frutos secos|mix energetico|mix fitness|mix frutos|pasas de uva|chips|pochoclo|chocolate|chocolatines|alfajor|alfajores|bon o bon|ferrero|bombon|bombones|caramelo|caramelos|gomitas?|chupetin|pastillas?|tic tac|turron|mantecol|oblea|barrita|barra de cereal|barra proteica|barra integra|chicle|beldent|topline|golosinas?|confites?|rocklets|keto bites|roll crocante|palito de maiz|arrocitas|crispino|crisppino)\b/;

const PASTA_RICE_LEGUMES_REGEX =
  /\b(?:fideos?|spaghetti|tallarin|tallarines|mostachol|tirabuzon|penne|rigatoni|fusilli|macarron|municion|dedalito|cabello de angel|noquis|gnocchi|ravioles|sorrentinos|capelettini|tortellini|lasagna|canelones|pasta seca|pasta fresca|tapas? de empanadas?|tapas? para empanadas?|tapas? de tarta|tapas? para tarta|pascualina|arroz|risotto|quinoa|cuscus|cous cous|polenta|semola|legumbres?|lentejas?|garbanzos?|porotos?|soja texturizada|sesamo|chia|lino|girasol pelado|amapola|semillas?|alpiste)\b/;

const SOFT_DRINKS_REGEX =
  /\b(?:gaseosa|coca cola|pepsi|sprite|fanta|seven up|7up|paso de los toros|schweppes|mirinda|manaos|cunnington|agua mineral|agua sin gas|agua con gas|agua saborizada|agua tonica|perrier|suerox|bebida hidratante|amargo terma|amargo blanco|terma|levite|aquarius|h2oh|villavicencio|eco de los andes|glaciar|bonaqua|soda|jugo|nectar|cepita|baggio|ades|citric|tang|clight|verao|isotonica|gatorade|powerade|energizante|red bull|monster|speed|kombucha|kefir|ice tea|te frio|limonada|pomelo 1 5|naranja 1 5|cola 2 25)\b/;

const BAKERY_REGEX =
  /\b(?:pan lactal|pan de molde|pan integral|pan salvado|pan blanco|pan hamburguesa|pan pancho|mignon|baguette|figazza|flautita|grisines|marineras|tostadas?|tostaditas|bizcochuelo|budin|magdalena|madalena|muffin|medialuna|factura|croissant|torta|tartaleta|pionono|pan dulce|rosca|pasteleria|panificado|prepizza|chipa|pan pita|pan arabe|fajitas?|tortillas? de trigo|rapiditas)\b/;

const BREAKFAST_REGEX =
  /\b(?:cafe|nescafe|dolca|arlistan|cabrales|la virginia|capsulas? de cafe|te verde|te rojo|te negro|te de|te en hebras|te clasico|te boldo|te manzanilla|te tilo|te check|boldo|hojas de te|infusion|infusiones|tisana|hierbas para|mate cocido|yerba|taragui|playadito|cbse|rosamonte|amanda|cruz de malta|mananita|canarias|cacao|nesquik|toddy|chocolatada en polvo|mermelada|dulce de leche|dulce de batata|dulce de membrillo|miel|jalea|mantequilla de mani|pasta de mani|cereales?|copos de maiz|avena|granola|muesli)\b/;

const PRODUCE_REGEX =
  /\b(?:manzana roja|manzana verde|banana|naranja ombligo|naranja para jugo|mandarina|limon fresco|pera|uva|frutilla|palta|durazno|pelon|ciruela|damasco|kiwi|sandia|melon|tomate redondo|tomate cherry|tomate perita fresco|papa negra|papa blanca|papa cepillada|batata|cebolla|ajo fresco|zanahoria|lechuga|espinaca|acelga|zapallo|calabaza|anco|cabutia|zapallito|zucchini|berenjena|morron rojo|morron verde|morron amarillo|pimiento|pepino|brocoli|coliflor|rucula|radicheta|remolacha|rabanito|apio|puerro|repollo|chaucha|hinojo|esparrago|jengibre|perejil|albahaca|cilantro|cebolla de verdeo|ensalada|mix de hojas|verdura|fruta fresca|espinaca deshidratada)\b/;

const PRODUCE_CATEGORY_FRESH_REGEX =
  /\b(?:frutas y verduras|verduleria|fruteria|frutas sueltas|frutas empaquetadas|hortalizas|verduras empaquetadas|verduras frescas|verduras cortadas|ensaladas listas|ensaladas preparadas)\b/;
const MEAT_CATEGORY_FRESH_REGEX =
  /\b(?:carniceria|carne vacuna|carnes y pescados|pollo y granja|pollo y aves|pollo y pavo|carne de cerdo|pescaderia|menudencias)\b/;

const HOME_BAZAAR_REGEX =
  /\b(?:taza|tazon|vaso|copa|jarra|termo|mate|bombilla|tupper|hermetico|bowl|plato|cubiertos?|cuchillo|tenedor|cuchara|azucarera|olla|sarten|cacerola|pava|fuente|molde|tabla de picar|colador|rallador|abrelatas|sacacorchos|vela|velas|sahumerio|difusor|percha|broche|pilas?|lampara|foco|alargue|cesto|canasto|organizador|botella deportiva|botella termica|fosforos?|bazar)\b/;

function stripSugarModifiers(t: string): string {
  return t.replace(
    /\b(?:sin|menos|con|cero|0|bano de|baja en|bajo en|reducid[oa] en)\s+azucar(?:es)?\b/g,
    " "
  );
}

function stripSaltAndOilModifiers(t: string): string {
  return t
    .replace(
      /\b(?:sin|con|baja en|bajo en|reducid[oa] en|menos)\s+sal(?:\s+agregada)?\b/g,
      " "
    )
    .replace(/\ben aceite(?:\s+(?:vegetal|de girasol|de oliva))?\b/g, " ");
}

function pickSubcategory(
  sector: CatalogSectorSlug,
  t: string
): string {
  switch (sector) {
    case "harinas-y-reposteria":
      if (/\b(?:pan rallado|rebozador|rebozadores|empanizador|empanizadores|panko|premezcla.*milanesa)\b/.test(t)) return "pan-rallado-y-rebozadores";
      if (/\b(?:harina|harinas|premezcla)\b/.test(t)) return "harinas-y-premezclas";
      if (/\b(?:azucar|mascabo|edulcorante|stevia)\b/.test(stripSugarModifiers(t))) return "azucar-y-edulcorantes";
      if (/\b(?:levadura|polvo para hornear|bicarbonato|gelatina|flan|postre en polvo|mousse|cobertura|chocolate para taza|esencia de vainilla|coco rallado|reposteria)\b/.test(t)) return "reposteria-y-coberturas";
      return "harinas-y-premezclas";

    case "bebidas-sin-alcohol":
      if (/\b(?:isotonica|gatorade|powerade|suerox|bebida hidratante|energizante|red bull|monster|speed)\b/.test(t)) return "isotonicas-y-energizantes";
      if (/\b(?:agua saborizada|levite|aquarius|h2oh|ser saborizada|terma|amargo)\b/.test(t)) return "aguas-saborizadas";
      if (/\b(?:gaseosa|coca cola|pepsi|sprite|fanta|seven up|7up|paso de los toros|schweppes|mirinda|manaos|cunnington|agua tonica|cola 2 25)\b/.test(t)) return "gaseosas";
      if (/\b(?:jugo|nectar|cepita|baggio|citric|tang|clight|verao|limonada|kombucha|kefir|ice tea|te frio)\b/.test(t)) return "jugos-y-polvo";
      return "aguas";

    case "bebidas-con-alcohol":
      if (/\b(?:espumante|champagne|brut|moet|chandon|sidra|frizze)\b/.test(t)) return "espumantes-y-sidras";
      if (/\b(?:cerveza|cervezas|birra|quilmes|brahma|heineken|stella|andes origen|patagonia|corona|imperial)\b/.test(t)) return "cervezas";
      if (/\b(?:fernet|branca|aperitivo|vermouth|vermut|campari|gancia|aperol|cynar|carpano|amargo obrero)\b/.test(t)) return "aperitivos-y-fernet";
      if (/\b(?:whisky|whiskey|gin|vodka|licor|ron|tequila|smirnoff|absolut|johnnie walker|baileys)\b/.test(t)) return "destilados-y-licores";
      return "vinos";

    case "lacteos-y-huevos":
      if (/\b(?:bebida de|bebida vegetal|leche de coco|leche de almendras?|leche de avena|leche de soja|ades)\b/.test(t)) return "bebidas-vegetales";
      if (/\b(?:yogur|yogurt|actimel)\b/.test(t)) return "yogures";
      if (/\b(?:manteca|margarina|crema de leche|crema para batir|crema chantilly|ghee)\b/.test(t)) return "manteca-crema-y-margarina";
      if (/\b(?:huevos?|maple|clara de huevo)\b/.test(t)) return "huevos";
      if (/\b(?:postre lacteo|serenito|danette|danonino)\b/.test(t)) return "postres-lacteos";
      return "leches";

    case "quesos-y-fiambres":
      if (/\b(?:untable|queso fundido|queso crema|adler|finlandia|casancrem|mendicrim|philadelphia|port salut|por salut|muzzarella|mozzarella|ricota|cremoso)\b/.test(t)) return "quesos-blandos-y-untables";
      if (/\b(?:salchicha|salchichas|chorizo seco|longaniza|salame|cantimpalo|jamon|mortadela|paleta|lomo ahumado|panceta|bondiola|pate|picadillo|fiambre)\b/.test(t)) return "fiambres";
      return "quesos-semiduros-y-duros";

    case "carniceria-y-polleria":
      if (/\b(?:pollo|pechuga|pata muslo|suprema|alitas?)\b/.test(t)) return "pollo-y-aves";
      if (/\b(?:cerdo|bondiola|carre|pechito|solomillo|matambrito)\b/.test(t)) return "cerdo";
      if (/\b(?:merluza|salmon|trucha|pejerrey|kanikama|lenguado|abadejo|gatuzo|langostinos?|camarones?|calamar|pescado|mariscos)\b/.test(t)) return "pescados-y-mariscos";
      return "carne-vacuna";

    case "verduleria-y-fruteria":
      if (
        /\b(?:ensaladas?|mix de hojas|mix verde|hojas verdes|brotes?|lechuga lavada|lechuga cortada|bandeja de verduras|listo para consumir)\b/.test(
          t
        )
      ) {
        return "ensaladas-listas";
      }
      if (
        /\b(?:rucula|puerro|verdeo|cebolla de verdeo|perejil|albahaca|cilantro|ciboulette|menta fresca|romero fresco|tomillo fresco|oregano fresco|salvia fresca|hierbas? frescas?)\b/.test(
          t
        )
      ) {
        return "hierbas-frescas";
      }
      if (/\b(?:manzana|banana|naranja|mandarina|limon|pera|uva|frutilla|palta|fruta)\b/.test(t)) return "frutas";
      return "verduras-y-hortalizas";

    case "panaderia-y-pasteleria":
      if (/\b(?:tostadas?|tostaditas?|grisines|marineras)\b/.test(t)) return "tostadas-y-grisines";
      if (/\b(?:torta|budin|magdalena|madalena|muffin|bizcochuelo|pionono|pan dulce|rosca|tartaleta|pasteleria|medialuna|factura|croissant)\b/.test(t)) return "tortas-y-budines";
      if (/\b(?:pan lactal|pan de molde|pan integral|pan salvado|pan blanco|pan hamburguesa|pan pancho|pan pita|pan arabe|fajitas?|tortillas?|rapiditas)\b/.test(t)) return "pan-de-molde-y-lactal";
      return "pan-fresco";

    case "congelados":
      if (/\b(?:helado|helados|palito helado|bombon helado)\b/.test(t)) return "helados-y-postres";
      if (/\b(?:pizzas?|lasagnas?|lasanas?|tartas?|rellenos? de tarta|empanadas?|canelones|comidas?)\b/.test(t)) return "pizzas-y-comidas";
      if (/\b(?:papa|papas|vegetales|arandanos|frutillas|frambuesas)\b/.test(t)) return "papas-y-vegetales";
      return "hamburguesas-y-rebozados";

    case "desayuno-y-merienda":
      if (/\b(?:mate cocido)\b/.test(t)) return "te-e-infusiones";
      if (/\b(?:yerba|taragui|playadito|cbse|rosamonte|amanda|cruz de malta|mananita|canarias)\b/.test(t)) return "yerba-mate";
      if (/\b(?:te|saquitos?|manzanilla|boldo|tilo|infusion|infusiones|tisana)\b/.test(t) && !/\bcafe\b/.test(t)) return "te-e-infusiones";
      if (/\b(?:cafe|nescafe|dolca|arlistan|cabrales|la virginia)\b/.test(t)) return "cafe";
      if (/\b(?:cacao|nesquik|toddy|chocolatada)\b/.test(t)) return "cacao-y-chocolatadas";
      if (/\b(?:mermelada|dulce de leche|dulce de batata|dulce de membrillo|miel|jalea|mantequilla de mani|pasta de mani)\b/.test(t)) return "mermeladas-miel-y-dulce";
      if (/\b(?:cereales?|copos|avena|granola|muesli)\b/.test(t)) return "cereales-avena-y-granolas";
      return "te-e-infusiones";

    case "galletitas-y-snacks":
      if (/\b(?:alfajor|alfajores|oblea|opera|rhodesia|tita)\b/.test(t)) return "alfajores-y-obleas";
      if (/\b(?:barritas?|barras? de cereal|barras? proteicas?|barras? integra|barras? de arroz|barras? arroz)\b/.test(t)) return "barras-de-cereal";
      if (/\b(?:mani|castanas|almendras|nueces|pistachos|avellanas|frutos secos|mix energetico|mix fitness|mix frutos|pasas de uva)\b/.test(t)) return "frutos-secos-y-mix";
      if (/\b(?:snack|snacks|papas fritas|lays|pringles|doritos|cheetos|chizitos|palitos salados|nachos|tubitos?|3d|chips|pochoclo|arrocitas|crispino|crisppino|roll crocante|palito de maiz|keto bites)\b/.test(t)) return "snacks-salados";
      if (/\b(?:chocolate|chocolatines|bon o bon|ferrero|bombon|bombones|caramelo|caramelos|gomitas?|chupetin|pastillas?|tic tac|turron|mantecol|chicle|beldent|topline|golosinas?|confites?|rocklets)\b/.test(t)) return "chocolates-y-golosinas";
      if (/\b(?:criollitas|traviata|kesitas|club social|cerealitas|talitas|saladas?|agua|cracker|galletas? de arroz|bizcochos?|don satur)\b/.test(t)) return "crackers-y-saladas";
      return "galletitas-dulces";

    case "pastas-arroz-y-legumbres":
      if (/\b(?:polenta|semola|semolin|prestopronta)\b/.test(t) && !NOT_POLENTA_SEMOLA_REGEX.test(t)) return "polenta-y-semola";
      if (/\b(?:pasta fresca|ravioles|sorrentinos|noquis|gnocchi|capelettini|tortellini|tapas? de|tapas? para|pascualina)\b/.test(t)) return "pastas-frescas-y-tapas";
      if (/\b(?:fideos?|pasta|spaghetti|tallarin|tallarines|mostachol|tirabuzon|penne|rigatoni|fusilli|macarron|municion|dedalito|cabello de angel|lasagna|canelones)\b/.test(t)) return "fideos-secos";
      if (/\b(?:arroz|risotto)\b/.test(t)) return "arroz";
      if (/\b(?:lentejas?|garbanzos?|porotos?|legumbres?|soja texturizada|quinoa|cuscus|cous cous|sesamo|chia|lino|girasol pelado|amapola|semillas?|alpiste)\b/.test(t)) return "legumbres-secas";
      return "fideos-secos";

    case "aceites-y-condimentos":
      if (/\b(?:aceite|rocio vegetal|ac cocinero|ac natura)\b/.test(stripSaltAndOilModifiers(t))) return "aceites";
      if (/\b(?:vinagre|aceto|jugo de limon)\b/.test(t)) return "vinagres-y-acetos";
      if (/\b(?:mayonesa|ketchup|mostaza|salsa golf)\b/.test(t)) return "mayonesa-ketchup-y-mostaza";
      if (/\b(?:caldo|sopa)\b/.test(t)) return "caldos-y-sopas";
      if (/\b(?:salsa|aderezo|chimichurri|alioli|tahini|hummus|pesto)\b/.test(t)) return "salsas-y-aderezos";
      return "especias-y-condimentos";

    case "conservas-y-enlatados":
      if (/\b(?:tomate|passata|salsa lista|salsa fileto|salsa filetto|filetto|salsa pomarola|pomarola|salsa bolognesa|salsa bolonesa|salsa portuguesa|salsa tuco|tuco|salsa pizza|salsa para pizza|salsa para pastas?)\b/.test(t)) return "tomate-y-pure";
      if (CANNED_FISH_REGEX.test(t)) return "atun-y-pescados";
      if (/\b(?:aceitunas?|pickles|pepinillos|alcaparras|morron(?:es)? en conserva|escabeche)\b/.test(t)) return "aceitunas-y-encurtidos";
      return "verduras-en-conserva";

    case "limpieza-del-hogar":
      if (/\b(?:ropa|suavizante|quitamanchas|jabon en polvo|jabon polvo|jabon blanco|jabon en pan|jabon pan|skip|ariel|downy|vivere|comfort|querubin)\b/.test(t)) return "lavado-de-ropa";
      if (/\b(?:detergente|lavavajilla|magistral|cif|platos)\b/.test(t)) return "lavavajillas-y-detergentes";
      if (/\b(?:lavandina|desinfectante|lysoform|ayudin|cloro)\b/.test(t)) return "lavandina-y-desinfectantes";
      if (/\b(?:esponja|escoba|secador|trapo|rejilla|balde|mopa|guantes|virulana|lana de acero)\b/.test(t)) return "esponjas-trapos-y-cepillos";
      if (/\b(?:insecticida|espiral|mosquito|raid|desodorante de ambiente|desodorante ambiente|aerosol ambiente|aromatizante|glade)\b/.test(t)) return "insecticidas-y-aromatizantes";
      return "pisos-y-superficies";

    case "salud-e-higiene":
      if (
        !NOT_SUPPLEMENTS_COMMON_FOOD_OR_COSMETIC_REGEX.test(t) &&
        SUPPLEMENTS_FITNESS_REGEX.test(t)
      ) {
        return "suplementos-y-fitness";
      }
      if (BABY_HYGIENE_BRANDS_REGEX.test(t)) return "higiene-y-cuidado-bebe";
      if (/\b(?:leche infantil|formula infantil|formula hipoalergenica|leche hipoalergenica|neocate|nutrilon|sancor bebe|enfabebe|papilla|leche bebe)\b/.test(t)) return "alimentacion-y-formulas";
      if (
        (/\b(?:panal|panales)\b/.test(t) ||
          (/\b(?:pampers|huggies|babysec|estrella baby|goodnites|nonisec|cotidian|comodin)\b/.test(
            t
          ) &&
            !/\b(?:toallitas?|jabon|shampoo|champu|crema|oleo|colonia|talco|protector(?:es)? diarios?|protector(?:es)? de camas?|cubre ?camas?|salea|toallas? femeninas?|aposit)\b/.test(
              t
            ))) &&
        !/\b(?:ropa interior|aposit|protector(?:es)? de camas?|cubre ?camas?|salea)\b/.test(t)
      ) {
        return "panales";
      }
      if (/\b(?:bebe|bebes)\b/.test(t) && /\b(?:shampoo|champu|acondicionador|jabon|crema|colonia|locion|aceite|talco|mamadera|chupete)\b/.test(t)) return "higiene-y-cuidado-bebe";
      if (/\b(?:copa menstrual|toallas? femeninas?|toallitas? femeninas?|protector(?:es)? diarios?|tampon(?:es)?|plenitud|ropa interior|aposit)\b/.test(t)) return "higiene-intima";
      if (/\b(?:pasta dental|crema dental|gel dental|dentifrico|cepillo dental|enjuague bucal|hilo dental)\b/.test(t)) return "cuidado-bucal";
      if (/\b(?:shampoo|champu|acondicionador|crema de enjuague|mascara capilar|tratamiento capilar|enjuague capilar|aceite capilar|aceite para cabello)\b/.test(t)) return "cabello";
      if (/\b(?:desodorante|antitranspirante)\b/.test(t)) return "desodorantes";
      if (/\b(?:prestobarba|maquina de afeitar|espuma de afeitar|crema de afeitar|after shave|depilatoria|barba)\b/.test(t)) return "afeitado-y-depilacion";
      if (/\b(?:protector solar|bronceador|crema facial|mascarilla facial|serum facial|agua micelar|desmaquillante|leche limpiadora|leche desmaquillante|crema hialuro|crema antiage|balsamo labial|quitaesmalte|esmalte)\b/.test(t)) return "cuidado-facial-y-solar";
      return "higiene-corporal-y-jabones";

    case "mascotas":
      if (/\b(?:casa|cucha|cama|colchoneta|puerta|vaiven|corralito|jaula|rascador|collar|correa|pretal|arnes|arenero|bandeja sanitaria|comedero|bebedero|plato|transportadora|bolso transportador|juguete|mordillo|soga|pelota|cepillo|peine|piedras|arena sanitaria|bolsas? sanitarias?|panal|shampoo|higiene|pipeta|antipulga|antiparasitario|neurocare|salud)\b/.test(t)) return "accesorios-mascotas";
      if (/\b(?:snack|dentastix|premio|hueso|galletit)\b/.test(t)) return "snacks-y-premios";
      if (/\b(?:gato|gatos|gatito|whiskas|cat chow|felino)\b/.test(t)) return "alimento-gato";
      return "alimento-perro";

    case "bazar-y-hogar":
      if (GARDEN_FERTILIZER_REGEX.test(t)) return "jardin-y-fertilizantes";
      if (AUTO_HARDWARE_REGEX.test(t)) return "automotor-y-ferreteria";
      if (BOOKS_STATIONERY_REGEX.test(t) || TOYS_LEISURE_REGEX.test(t)) return "juguetes-y-tiempo-libre";
      if (
        APPAREL_TEXTILE_REGEX.test(t) ||
        /\b(?:pilas?|lampara|foco|alargue|fosforos?|percha|broche|cesto|canasto|organizador|vela|velas|sahumerio|difusor|carbon|parrilla)\b/.test(t)
      ) {
        return "organizacion-y-hogar";
      }
      return "cocina-y-utensilios";

    case "descartables-y-embalaje":
      if (/\b(?:papel higienico)\b/.test(t)) return "papel-higienico";
      if (/\b(?:bolsa|bolsas)\b/.test(t)) return "bolsas";
      if (/\b(?:papel aluminio|papel manteca|film|vasos?|platos?|cubiertos?|bandejas?|sorbetes?|escarbadientes|palillos|filtros? de cafe|filtro de cafe|cinta|caja|embalar|embalaje)\b/.test(t)) return "papel-aluminio-y-film";
      return "rollos-de-cocina-y-servilletas";
  }
}

/**
 * Clasifica determinísticamente un producto en `(sector, subcategory)` de la taxonomía cerrada,
 * o `{ sector: null, subcategory: null }` si no pertenece a la taxonomía.
 */
export function classifyProductSectorAndSubcategory(
  input: SectorClassificationInput
): SectorClassificationResult {
  const titleNorm = norm(input.title);
  const brandNorm = norm(input.brand ?? "");
  const catNorm = norm(
    [input.category ?? "", ...(input.rawCategories ?? [])].join(" ")
  );
  const merchantNorm = norm(input.merchantName ?? "");

  if (!titleNorm && !catNorm) return { sector: null, subcategory: null };

  if (EXCLUDED_NON_GROCERY_REGEX.test(titleNorm)) {
    return { sector: null, subcategory: null };
  }

  const combinedTitleBrand = `${titleNorm} ${brandNorm}`.trim();
  const combinedAll = `${titleNorm} ${brandNorm} ${catNorm}`.trim();
  const hasFoodCategoryHint = FOOD_CATEGORY_HINT_REGEX.test(catNorm);

  const finish = (sector: CatalogSectorSlug): SectorClassificationResult => ({
    sector,
    subcategory: pickSubcategory(sector, combinedTitleBrand || catNorm),
  });

  // 0a. Tiendas exclusivamente de mascotas (Puppis, Timoteo Pet Shop, Nutrican) -> siempre mascotas
  //     (prioridad absoluta antes de palabras ambiguas como juguete, pelota, tazón, vino, salmón, condimento, barra)
  if (PET_STORE_REGEX.test(merchantNorm)) {
    return finish("mascotas");
  }

  // 0b. Bebidas con Alcohol antes de Mascotas genérico (evita que "Vino Perro Callejero" caiga en mascotas; excluye vinagre/aceto/levadura de cerveza)
  if (
    !/\b(?:vinagre|aceto|levadura|alimento|balanceado|perro adulto|cachorro|gato)\b/.test(titleNorm) &&
    ALCOHOL_REGEX.test(combinedTitleBrand)
  ) {
    return finish("bebidas-con-alcohol");
  }

  // 1. Mascotas (incluye marcas pet-only inequívocas como Golocan, Mon Ami, Pawise, CanCat, M-Pets, Benebone)
  if (
    /\bmascotas?\b/.test(catNorm) ||
    PET_REGEX.test(combinedTitleBrand) ||
    /\b(?:golocan|mon ami|pawise|cancat|m pets|mpets|benebone)\b/.test(combinedTitleBrand)
  ) {
    return finish("mascotas");
  }

  // 1b. Suplementos, proteínas y dietética funcional -> salud-e-higiene / suplementos-y-fitness
  //     (nunca capturar alimentos comunes o shampoos/acondicionadores con proteína/colágeno)
  if (
    !NOT_SUPPLEMENTS_COMMON_FOOD_OR_COSMETIC_REGEX.test(titleNorm) &&
    SUPPLEMENTS_FITNESS_REGEX.test(combinedTitleBrand)
  ) {
    return {
      sector: "salud-e-higiene",
      subcategory: "suplementos-y-fitness",
    };
  }

  // 1c. Jardín/fertilizantes y Automotor/ferretería -> bazar-y-hogar (antes de aceites, harinas y perfumería)
  if (GARDEN_FERTILIZER_REGEX.test(combinedTitleBrand)) {
    return {
      sector: "bazar-y-hogar",
      subcategory: "jardin-y-fertilizantes",
    };
  }
  if (AUTO_HARDWARE_REGEX.test(combinedTitleBrand)) {
    return {
      sector: "bazar-y-hogar",
      subcategory: "automotor-y-ferreteria",
    };
  }

  // 2. Bebés y Pañales -> salud-e-higiene (excluye galletitas "panal", pañales para adultos y desinfectantes/limpiadores aroma bebé)
  if (
    !/\b(?:galletitas?|galletas?|adultos?|plenitud|desinf|desinfectante|ayudin|poett|lavandina|limpiador|suavizante|perf\b)\b/.test(
      titleNorm
    ) &&
    BABY_REGEX.test(combinedAll)
  ) {
    return finish("salud-e-higiene");
  }

  // 3. Alcohol medicinal / en gel (bebidas con alcohol ya fueron resueltas en paso 0b)
  if (MEDICINAL_ALCOHOL_REGEX.test(titleNorm)) {
    return {
      sector: "salud-e-higiene",
      subcategory: "higiene-corporal-y-jabones",
    };
  }

  // 5. Papeles y Descartables (incluye papel higiénico)
  if (DISPOSABLES_REGEX.test(combinedTitleBrand)) {
    return finish("descartables-y-embalaje");
  }

  // 6. Salud e Higiene — reglas compuestas inequívocas (evita capturar indumentaria/textiles "de algodón")
  if (
    !APPAREL_TEXTILE_REGEX.test(titleNorm) &&
    PERSONAL_CARE_EXPLICIT_REGEX.test(titleNorm)
  ) {
    return finish("salud-e-higiene");
  }

  // 7. Limpieza del Hogar
  if (CLEANING_REGEX.test(titleNorm) || /\blimpieza\b/.test(catNorm)) {
    return finish("limpieza-del-hogar");
  }

  // 7b. Jabón líquido/barra y desodorante personal
  if (PERSONAL_CARE_SOAP_AND_DEO_REGEX.test(titleNorm)) {
    return finish("salud-e-higiene");
  }

  // 7c. Perfumería / cuidado personal por categoría (nunca si categoría de origen es alimentos)
  if (
    !hasFoodCategoryHint &&
    (PERSONAL_CARE_SUPPLEMENTS_REGEX.test(titleNorm) ||
      /\b(?:perfumeria|cuidado personal|higiene personal|dermocosmetica|cuidado capilar|cuidado bucal)\b/.test(
        catNorm
      ))
  ) {
    return finish("salud-e-higiene");
  }

  // 8. Congelados
  if (FROZEN_REGEX.test(combinedAll)) {
    return finish("congelados");
  }

  // 8a. Postres lácteos refrigerados (Danette, Serenito, Shimmy, Sandy, postre/flan lácteo) antes de chocolates/dulce/repostería
  if (
    !NOT_DAIRY_DESSERT_REGEX.test(titleNorm) &&
    (DAIRY_DESSERT_REGEX.test(combinedTitleBrand) ||
      (DAIRY_DESSERT_GENERIC_REGEX.test(titleNorm) &&
        (DAIRY_DESSERT_BRAND_REGEX.test(combinedTitleBrand) ||
          /\b(?:postres?|lacteos?|flanes?)\b/.test(catNorm))))
  ) {
    return {
      sector: "lacteos-y-huevos",
      subcategory: "postres-lacteos",
    };
  }

  // 8a2. Bebidas vegetales (NotMilk, Silk, Ades/La Serenísima almendra/soja/avena/coco) antes de frutos secos, chocolates, aceites y jugos
  if (
    !NOT_PLANT_BASED_MILK_REGEX.test(titleNorm) &&
    (PLANT_BASED_MILK_REGEX.test(combinedTitleBrand) ||
      (PLANT_BASED_MILK_BRAND_REGEX.test(combinedTitleBrand) &&
        PLANT_BASED_MILK_BASE_REGEX.test(titleNorm)))
  ) {
    return {
      sector: "lacteos-y-huevos",
      subcategory: "bebidas-vegetales",
    };
  }

  // 8a3. Polenta, sémola y semolín antes de Harinas y Premezclas (excluye fideos de semolín y premezclas de chipa/torta)
  if (
    !NOT_POLENTA_SEMOLA_REGEX.test(titleNorm) &&
    POLENTA_SEMOLA_REGEX.test(combinedTitleBrand)
  ) {
    return {
      sector: "pastas-arroz-y-legumbres",
      subcategory: "polenta-y-semola",
    };
  }

  // 8b. Conservas de pescado ("atún en aceite", "caballa en aceite") -> siempre conservas-y-enlatados antes de aceites
  if (CANNED_FISH_REGEX.test(combinedTitleBrand)) {
    return {
      sector: "conservas-y-enlatados",
      subcategory: "atun-y-pescados",
    };
  }

  // 8c. Salsas listas / puré de tomate / filetto / pomarola / tuco -> siempre conservas-y-enlatados / tomate-y-pure
  if (
    !NOT_TOMATO_SAUCE_REGEX.test(titleNorm) &&
    TOMATO_SAUCE_PUREE_REGEX.test(combinedTitleBrand)
  ) {
    return {
      sector: "conservas-y-enlatados",
      subcategory: "tomate-y-pure",
    };
  }

  // 9. Harinas y Repostería (ignora modificadores "sin azúcar" / "menos azúcar" / "con azúcar" / "baño de azúcar")
  const titleForSugarCheck = stripSugarModifiers(titleNorm);
  if (
    !NOT_FLOUR_BAKING_REGEX.test(titleNorm) &&
    (FLOUR_BAKING_REGEX.test(titleForSugarCheck) || /\b(?:harinas?|reposteria)\b/.test(catNorm))
  ) {
    return finish("harinas-y-reposteria");
  }

  // 10. Quesos y Fiambres antes de Aceites y Condimentos (evita que quesos/lomos con pimienta/orégano/pesto/chimichurri caigan en condimentos)
  if (
    !NOT_CHEESE_DELI_REGEX.test(titleNorm) &&
    !/\bsnacks?\b/.test(catNorm) &&
    !MEAT_CATEGORY_FRESH_REGEX.test(catNorm) &&
    CHEESE_DELI_REGEX.test(combinedTitleBrand)
  ) {
    return finish("quesos-y-fiambres");
  }

  // 11. Aceites y Condimentos (ignora "sin sal" / "con sal" / "en aceite" y snacks saborizados)
  const titleBrandForCondiments = stripSaltAndOilModifiers(combinedTitleBrand);
  if (
    !/\b(?:papas fritas|snack|snacks|chips|galletit|sabor miel y mostaza|sabor mostaza|tostadas?|tostaditas?|manteca|margarina|arvejas|choclo|conserva)\b/.test(
      titleNorm
    ) &&
    OILS_CONDIMENTS_REGEX.test(titleBrandForCondiments)
  ) {
    return finish("aceites-y-condimentos");
  }

  // 12. Lácteos y Huevos
  if (
    !/\b(?:dulce de leche|chocolate|chocolatin|alfajor|galletitas?|galletas?|caramelo|bombon|turron|barra|fideos?|spaghetti|tallarin|tallarines|pasta|al huevo|con huevo)\b/.test(
      titleNorm
    ) &&
    DAIRY_EGGS_REGEX.test(combinedTitleBrand)
  ) {
    return finish("lacteos-y-huevos");
  }

  // 13. Carnicería y Pollería (excluye galletas de arroz "cuadrada", caldos, snacks, etc.)
  if (
    !/\b(?:caldo|sopa|snack|roll crocante|salsa|condimento|carbon|lena|galleta|galletitas?|arrozen|arroz)\b/.test(titleNorm) &&
    (MEAT_POULTRY_REGEX.test(combinedTitleBrand) ||
      (MEAT_CATEGORY_FRESH_REGEX.test(catNorm) &&
        !/\b(?:congelad|conserva|enlatad|fiambre|queso|embutido seco|carbon|lena)\b/.test(catNorm)))
  ) {
    return finish("carniceria-y-polleria");
  }

  // 14. Conservas y Enlatados
  if (CANNED_REGEX.test(combinedTitleBrand)) {
    return finish("conservas-y-enlatados");
  }

  // 15. Galletitas y Snacks (tostadas y tostadas de arroz pertenecen a panaderia-y-pasteleria / tostadas-y-grisines)
  if (
    !/\b(?:tostadas?|tostaditas?)\b/.test(titleNorm) &&
    (SNACKS_COOKIES_REGEX.test(combinedTitleBrand) ||
      /\b(?:galletitas|golosinas|chocolates|snacks|caramelos|bombones|gomitas)\b/.test(
        catNorm
      ))
  ) {
    return finish("galletitas-y-snacks");
  }

  // 16. Pastas, Arroz y Legumbres (tostadas de arroz pertenecen a panaderia-y-pasteleria / tostadas-y-grisines)
  if (
    !/\b(?:tostadas?|tostaditas?)\b/.test(titleNorm) &&
    (PASTA_RICE_LEGUMES_REGEX.test(combinedTitleBrand) ||
      /\b(?:pastas|legumbres)\b/.test(catNorm))
  ) {
    return finish("pastas-arroz-y-legumbres");
  }

  // 17. Bebidas sin Alcohol
  if (SOFT_DRINKS_REGEX.test(combinedTitleBrand)) {
    return finish("bebidas-sin-alcohol");
  }

  // 18. Panadería y Pastelería
  if (
    BAKERY_REGEX.test(combinedTitleBrand) ||
    /\b(?:pasteleria|panificados)\b/.test(catNorm)
  ) {
    return finish("panaderia-y-pasteleria");
  }

  // 19. Desayuno y Merienda
  if (
    BREAKFAST_REGEX.test(combinedTitleBrand) ||
    /\b(?:desayuno|granola|yerbas|infusiones)\b/.test(catNorm)
  ) {
    return finish("desayuno-y-merienda");
  }

  // 20. Verdulería y Frutería (incluye productos de nodos VTEX de Frutas y Verduras frescas, excluyendo frutos secos/huevos/congelados)
  if (
    PRODUCE_REGEX.test(combinedTitleBrand) ||
    (PRODUCE_CATEGORY_FRESH_REGEX.test(catNorm) &&
      !/\b(?:frutas? secas?|desecad|huevos?|legumbres?|semillas?|congelad|conserva)\b/.test(catNorm) &&
      !/\b(?:nueces|almendras|mani|pasas|castanas|avellanas|pistachos|huevo|huevos|maple)\b/.test(titleNorm))
  ) {
    return finish("verduleria-y-fruteria");
  }

  // 21. Bazar y Hogar (excluye copa menstrual y "Copa de Oro" en conservas; incluye librería, juguetes e indumentaria)
  if (
    !/\b(?:copa menstrual|copa de oro|en almibar|en mitades)\b/.test(titleNorm) &&
    (HOME_BAZAAR_REGEX.test(combinedTitleBrand) ||
      BOOKS_STATIONERY_REGEX.test(combinedTitleBrand) ||
      TOYS_LEISURE_REGEX.test(combinedTitleBrand) ||
      APPAREL_TEXTILE_REGEX.test(combinedTitleBrand))
  ) {
    return finish("bazar-y-hogar");
  }

  return { sector: null, subcategory: null };
}

/**
 * Helper retrocompatible que devuelve únicamente el `sector` canónico o `null`.
 */
export function classifyProductSector(
  input: SectorClassificationInput
): CatalogSectorSlug | null {
  return classifyProductSectorAndSubcategory(input).sector;
}
