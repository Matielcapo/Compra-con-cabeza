/**
 * Taxonomía canónica de 20 sectores para el comparador 100% online.
 * Fuente única de verdad compartida entre backend (`GET /api/sectors`, `GET /api/search`)
 * y frontend (`SectorGrid`, `SearchWorkspace`).
 */

export interface CatalogSectorDefinition {
  readonly number: string;
  readonly slug: CatalogSectorSlug;
  readonly label: string;
  readonly iconPath: string;
}

export const CATALOG_SECTORS = [
  { number: "01", slug: "almacen", label: "Almacén", iconPath: "/sectors/almacen.svg" },
  {
    number: "02",
    slug: "bebidas-sin-alcohol",
    label: "Bebidas sin Alcohol",
    iconPath: "/sectors/bebidas-sin-alcohol.svg",
  },
  {
    number: "03",
    slug: "bebidas-con-alcohol",
    label: "Bebidas con Alcohol",
    iconPath: "/sectors/bebidas-con-alcohol.svg",
  },
  {
    number: "04",
    slug: "lacteos-y-huevos",
    label: "Lácteos y Huevos",
    iconPath: "/sectors/lacteos-y-huevos.svg",
  },
  {
    number: "05",
    slug: "quesos-y-fiambres",
    label: "Quesos y Fiambres",
    iconPath: "/sectors/quesos-y-fiambres.svg",
  },
  {
    number: "06",
    slug: "carniceria-y-polleria",
    label: "Carnicería y Pollería",
    iconPath: "/sectors/carniceria-y-polleria.svg",
  },
  {
    number: "07",
    slug: "verduleria-y-fruteria",
    label: "Verdulería y Frutería",
    iconPath: "/sectors/verduleria-y-fruteria.svg",
  },
  {
    number: "08",
    slug: "panaderia-y-pasteleria",
    label: "Panadería y Pastelería",
    iconPath: "/sectors/panaderia-y-pasteleria.svg",
  },
  {
    number: "09",
    slug: "congelados",
    label: "Congelados",
    iconPath: "/sectors/congelados.svg",
  },
  {
    number: "10",
    slug: "desayuno-y-merienda",
    label: "Desayuno y Merienda",
    iconPath: "/sectors/desayuno-y-merienda.svg",
  },
  {
    number: "11",
    slug: "galletitas-y-snacks",
    label: "Galletitas y Snacks",
    iconPath: "/sectors/galletitas-y-snacks.svg",
  },
  {
    number: "12",
    slug: "pastas-y-arroz",
    label: "Pastas y Arroz",
    iconPath: "/sectors/pastas-y-arroz.svg",
  },
  {
    number: "13",
    slug: "aceites-y-aderezos",
    label: "Aceites y Aderezos",
    iconPath: "/sectors/aceites-y-aderezos.svg",
  },
  {
    number: "14",
    slug: "conservas-y-enlatados",
    label: "Conservas y Enlatados",
    iconPath: "/sectors/conservas-y-enlatados.svg",
  },
  {
    number: "15",
    slug: "limpieza-del-hogar",
    label: "Limpieza del Hogar",
    iconPath: "/sectors/limpieza-del-hogar.svg",
  },
  {
    number: "16",
    slug: "perfumeria-y-aseo",
    label: "Perfumería y Aseo",
    iconPath: "/sectors/perfumeria-y-aseo.svg",
  },
  {
    number: "17",
    slug: "bebes-y-panales",
    label: "Bebés y Pañales",
    iconPath: "/sectors/bebes-y-panales.svg",
  },
  {
    number: "18",
    slug: "mascotas",
    label: "Mascotas",
    iconPath: "/sectors/mascotas.svg",
  },
  {
    number: "19",
    slug: "bazar-y-hogar",
    label: "Bazar y Hogar",
    iconPath: "/sectors/bazar-y-hogar.svg",
  },
  {
    number: "20",
    slug: "descartables-y-embalaje",
    label: "Descartables y Embalaje",
    iconPath: "/sectors/descartables-y-embalaje.svg",
  },
] as const;

export type CatalogSectorSlug = (typeof CATALOG_SECTORS)[number]["slug"];

const SECTOR_BY_SLUG = new Map<string, CatalogSectorDefinition>(
  CATALOG_SECTORS.map((s) => [s.slug, s])
);

export function isValidSectorSlug(
  value: string | null | undefined
): value is CatalogSectorSlug {
  if (!value) return false;
  return SECTOR_BY_SLUG.has(value.trim().toLowerCase());
}

export function getSectorBySlug(
  slug: string | null | undefined
): CatalogSectorDefinition | null {
  if (!slug) return null;
  return SECTOR_BY_SLUG.get(slug.trim().toLowerCase()) ?? null;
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

// 0. Exclusiones explícitas (artículos fuera de taxonomía de supermercado/hogar)
const EXCLUDED_NON_GROCERY_REGEX =
  /\b(?:tabaco|cigarrillos?|papelillos?|blunt|encendedor(?:es)?|clipper|papel ocb|papel smoking|papel stamps|papel zeus|papel gizeh|papel celulosa|papel de arroz zeus|bandeja 3rayos|picador|grinder|pipa|bong|filtros? gizeh|filtros? ocb|filtros? slim|filtros? regulares|anafe|heladera|lavarropas|secarropas|televisor|smart tv|microondas|aire acondicionado|notebook|celular|smartphone|colchon|sommier|neumatico|bordeadora|taladro|amoladora|bicicleta|campera|zapatillas?|harina de hueso|tierra fertil|fertilizante|maceta|aceite lubricante|aceite de motor|aceite motor|15w 40|10w 40|5w 30|5w 40)\b/;

// Categorías de origen confiables de alimentos/despensa (impiden secuestro por keywords cosméticas ambiguas)
const FOOD_CATEGORY_HINT_REGEX =
  /\b(?:almacen|harinas?|despensa|dietetica|bebidas?|lacteos?|quesos?|fiambres?|pastas?|arroz|golosinas?|galletitas?|snacks?|panaderia|congelados?|carniceria|verduleria|frutas?|verduras?|conservas?|aderezos?|desayuno|merienda|infusiones|yerbas?|reposteria|kiosco)\b/;

// 1. Mascotas (siempre antes que Almacén / Galletitas / Snacks)
const PET_STORE_REGEX = /\b(?:nutrican|timoteo pet|pet shop|petshop)\b/;
const PET_REGEX =
  /\b(?:perro|perros|gato|gatos|cachorro|cachorros|adulto razas|raza pequena|raza mediana|raza grande|pipeta|piedras sanitarias|alimento balanceado|alimento seco|alimento humedo|snack dental|dentastix|whiskas|pedigree|royal canin|pro plan|dog chow|cat chow|fawna|eukanuba|iams|sabrositos|vitalcan|excellent gato|excellent perro|pouch perro|pouch gato|alimento adulto carne|alimento para gato|alimento para perro|collares? perro|correa perro|correa ajuste|arena sanitaria|rascador)\b/;

// 2. Bebés y Pañales (antes que Perfumería y Lácteos)
const BABY_REGEX =
  /\b(?:panal|panales|bebe|bebes|mamadera|chupete|toallitas humedas bebe|toallitas bebe|leche infantil|formula infantil|nutrilon|sancor bebe|enfabebe|pampers|huggies|babysec|estrella baby|oleo calcareo|aceite para bebe|aceite bebe|mordillo|biberon|papilla)\b/;

// 3. Alcohol medicinal / antiséptico (ANTES de Bebidas con Alcohol)
const MEDICINAL_ALCOHOL_REGEX =
  /\b(?:alcohol en gel|alcohol etilico|alcohol 70|alcohol 96|alcohol medicinal|alcohol rectificado|alcohol puro|alcohol boricado|alcohol fino)\b/;

// 4. Bebidas con Alcohol (antes que Bebidas sin Alcohol; excluye vinagre/aceto y alcohol medicinal)
const ALCOHOL_REGEX =
  /\b(?:vino|vinos|cerveza|cervezas|whisky|whiskey|gin|fernet|vodka|espumante|champagne|chandon|aperitivo|sidra|licor|malbec|cabernet|chardonnay|torrontes|sauvignon|merlot|syrah|pinot|vino rose|rose 750|vermouth|vermut|campari|gancia|ron|tequila|birra|frizze|smirnoff|branca|quilmes|brahma|heineken|stella artois|andes origen|cerveza patagonia|cerveza corona|aperol|cynar|carpano|absolut|johnnie walker|baileys|amargo obrero)\b/;

// 5. Descartables y Embalaje (antes que Limpieza y Perfumería; excluye papel higiénico)
const DISPOSABLES_REGEX =
  /\b(?:servilletas?|rollo de cocina|rollo cocina|papel de cocina|papel cocina|papel aluminio|papel manteca|film adherente|film pvc|bolsas? de residuos?|bolsas? residuos?|bolsa consorcio|bolsa arranque|vasos? descartables?|platos? descartables?|cubiertos? descartables?|bandejas? descartables?|cinta de embalar|cinta embalar|escarbadientes|palillos|sorbetes?|guantes descartables?|filtros? de cafe)\b/;

// 6. Perfumería y Aseo — reglas compuestas inequívocas (ANTES de Limpieza, Lácteos, Pastas, Aceites y Bazar)
const PERSONAL_CARE_EXPLICIT_REGEX =
  /\b(?:copa menstrual|toallas? femeninas?|toallitas? femeninas?|protector(?:es)? diarios?|tampon(?:es)?|panales? para adultos?|plenitud|papel higienico|pasta dental|crema dental|dentifrico|cepillo dental|enjuague bucal|hilo dental|shampoo|champu|acondicionador|crema de enjuague|mascara capilar|tratamiento capilar|enjuague capilar|mascarilla facial|crema facial|crema corporal|crema hidratante|crema nutritiva|crema antiage|crema para manos|crema manos|crema de manos|crema de afeitar|crema depilatoria|crema hialuro|protector solar|bronceador|leche corporal|leche limpiadora|leche desmaquillante|leche reafirmante|leche ultra reafirmante|leche solar|leche hidratante|aceite corporal|aceite bronceador|aceite esencial|aceite capilar|aceite para cabello|aceite para barba|aceite de jojoba|aceite de rosa mosqueta|aceite de ricino|sales? de bano|sal de bano|esponja de bano|esponja vegetal|esponja corporal|esponja exfoliante|esponja marina|jabon de tocador|jabon tocador|jabon liquido manos|jabon liquido para manos|jabon para manos|jabon liquido corporal|jabon corporal|jabon de glicerina|jabon glicerina|jabon cremoso|jabon facial|jabon antibacterial|gel de ducha|desodorante corporal|desodorante aerosol|desodorante roll on|desodorante barra|antitranspirante|agua micelar|desmaquillante|quitaesmalte|esmalte de unas|prestobarba|maquina de afeitar|espuma de afeitar|after shave|algodon|hisopos?|cotonetes?|repelente|perfume|colonia|body splash|serum facial|balsamo labial|talco|higiene personal|cosmetica)\b/;

// 7. Limpieza del Hogar (jabón ropa/platos/polvo/pan/blanco y esponja de cocina/acero)
const CLEANING_REGEX =
  /\b(?:lavandina|detergente|lavavajilla|jabon liquido para ropa|jabon liquido ropa|jabon para la ropa|jabon en polvo|jabon polvo|jabon ropa|jabon blanco|jabon en pan|jabon pan|jabon platos|jabon baja espuma|jabon para diluir|suavizante|quitamanchas|desinfectante|limpiador|limpiavidrios|desodorante de ambiente|desodorante ambiente|aerosol ambiente|insecticida|espiral|tableta mosquito|raid|lysoform|ayudin|procenex|poett|cif|magistral|skip|ariel|downy|vivere|comfort|esponja de cocina|esponja cocina|esponja de acero|esponja acero|esponja fibra|esponja doble uso|esponja abrasiva|esponja limpieza|esponja|escoba|secador de piso|trapo de piso|trapo piso|rejilla|balde|mopa|lustramuebles|cera para piso|destapacanerias|pastilla inodoro|canasta inodoro|guantes de limpieza|virulana|lana de acero|desengrasante|antisarro|cloro)\b/;

// Jabón líquido / en barra genérico cuando no cayó en Limpieza (ej. Dove, Lux, Rexona, Plusbelle, Palmolive, Nivea, Jabón Liq.)
const PERSONAL_CARE_SOAP_AND_DEO_REGEX =
  /\b(?:jabon liq|jabon liquido|jabon en barra|jabon barra|desodorante)\b/;

// Suplementos / farmacia (solo si NO es alimento/harina/bebida/lácteo)
const PERSONAL_CARE_SUPPLEMENTS_REGEX =
  /\b(?:suplemento dietario|multivitaminico|colageno|triptofano|creatina|tintura madre|extracto liquido|vitamina c comprimidos|vitamina d comprimidos|magnesio comprimidos|capsulas de magnesio)\b/;

// 8. Congelados
const FROZEN_REGEX =
  /\b(?:congelado|congelada|congelados|helado|helados|palito helado|bombon helado|papa noisette|papas prefritas|papas baston|patitas de pollo|nuggets|medallones?|hamburguesas?|paty|pizza congelada|vegetales congelados|arandanos congelados|frutillas congeladas|frambuesas congeladas|milanesas? de soja|milanesas? veggie|bocaditos de pollo)\b/;

// 9. Harinas de almacén (ANTES de Pastas, Snacks, Conservas, Desayuno y Panadería)
const FLOUR_PANTRY_REGEX =
  /\b(?:harina|harinas|premezcla para|premezcla sin tacc|premezcla pizza|premezcla pan|premezcla bizcochuelo)\b/;
const NOT_FLOUR_ITEM_REGEX =
  /\b(?:tubitos?|galletit|galletas?|talitas?|snack|rebozador|pan rallado|fideos?|spaghetti|aceite en aerosol|rocio vegetal|harina de hueso)\b/;

// 10. Aceites comestibles y Aderezos (ANTES de Lácteos para "aceite en aerosol manteca")
const OILS_CONDIMENTS_REGEX =
  /\b(?:aceite en aerosol|rocio vegetal|aceite de girasol|aceite de oliva|aceite de maiz|aceite de coco|aceite mezcla|aceite canola|aceite alto oleico|aceite virgen|aceite extra virgen|aceite vegetal|aceite comestible|aceite|vinagre|aceto|mayonesa|ketchup|mostaza|salsa golf|salsa barbacoa|salsa de soja|salsa soja|salsa tabasco|salsa picante|salsa teriyaki|salsa cesar|aderezo|chimichurri|alioli|tahini|hummus|pesto|jugo de limon|ac cocinero|ac natura)\b/;

// 11. Quesos y Fiambres
const CHEESE_DELI_REGEX =
  /\b(?:queso|quesos|muzzarella|mozzarella|port salut|por salut|tybo|dambo|reggianito|sardo|parmesano|roquefort|provolone|cheddar|queso untable|finlandia|casancrem|mendicrim|philadelphia|jamon cocido|jamon crudo|salame|mortadela|paleta cocida|lomo ahumado|panceta|bondiola|longaniza|chorizo seco|cantimpalo|salchicha|salchichas|pate|picadillo|fiambre|fetas de queso|queso rallado|queso crema)\b/;
const NOT_CHEESE_DELI_REGEX =
  /\b(?:sabor queso|sabor jamon|sabor panceta|tubitos?|3d|cheetos|doritos|lays|pringles|galletit|snack|snacks|papas fritas|chizito|palito|arrocita|crisp|nachos|talitas?|keto|harina)\b/;

// 12. Lácteos y Huevos (excluye dulce de leche, chocolates/galletitas y cosmética)
const DAIRY_EGGS_REGEX =
  /\b(?:leche entera|leche descremada|leche semi descremada|leche parcialmente|leche chocolatada|leche en polvo|leche condensada|leche evaporada|leche larga vida|leche fresca|leche sin lactosa|bebida de almendras?|bebida de avena|bebida de coco|bebida de soja|bebida de nuez|bebida vegetal|yogur|yogurt|crema de leche|manteca|margarina|ricota|ricotta|postre lacteo|serenito|danette|danonino|actimel|huevos?|maple|clara de huevo)\b/;

// 13. Carnicería y Pollería
const MEAT_POULTRY_REGEX =
  /\b(?:pollo fresco|pechuga de pollo|pata muslo|suprema de pollo|milanesa de pollo|carne vacuna|asado|vacio|bife|nalga|peceto|cuadril|lomo vacuno|bondiola de cerdo|carre de cerdo|pechito de cerdo|carne picada|chorizo fresco|morcilla|filet de merluza|merluza|salmon rosado|pescado fresco|pollo entero)\b/;

// 14. Conservas y Enlatados
const CANNED_REGEX =
  /\b(?:atun|caballa|sardina|sardinas|jurel|mejillones?|berberechos?|duraznos? en almibar|anana en almibar|coctel de frutas|arvejas|choclo en lata|choclo cremoso|choclo amarillo|lentejas en lata|garbanzos en lata|porotos en lata|jardinera|pure de tomate|tomate triturado|tomate cubeteado|tomate perita|extracto de tomate|salsa de tomate|salsa fileto|salsa pomarola|salsa bolognesa|salsa portuguesa|aceitunas?|pickles|pepinillos|alcaparras|palmitos|champinones?|morron en conserva|conserva|enlatado)\b/;

// 15. Galletitas y Snacks
const SNACKS_COOKIES_REGEX =
  /\b(?:galletitas?|galletas? de arroz|barras? de arroz|barras? arroz|tostaditas? de arroz|cookie|cookies|bizcochos?|don satur|oreo|pepitos|chocolinas|sonrisas|opera|rumba|melba|lincoln|criollitas|traviata|kesitas|club social|cerealitas|okebon|talitas|snack|snacks|tubitos? de harina|3d mega|papas fritas|lays|pringles|doritos|cheetos|chizitos|palitos salados|nachos|mani|castanas|almendras|nueces|pistachos|avellanas|frutos secos|mix energetico|mix fitness|mix frutos|pasas de uva|chips|pochoclo|chocolate|chocolatines|alfajor|alfajores|bon o bon|ferrero|bombon|bombones|caramelo|caramelos|gomitas?|chupetin|pastillas?|tic tac|turron|mantecol|oblea|barrita|barra de cereal|barra proteica|barra integra|chicle|beldent|topline|golosinas?|confites?|rocklets|keto bites|roll crocante|palito de maiz|arrocitas|crispino|crisppino)\b/;

// 16. Pastas y Arroz (excluye galletitas/snacks de arroz y pasta dental)
const PASTA_RICE_REGEX =
  /\b(?:fideos?|spaghetti|tallarin|tallarines|mostachol|tirabuzon|penne|rigatoni|fusilli|macarron|municion|dedalito|cabello de angel|noquis|gnocchi|ravioles|sorrentinos|capelettini|tortellini|lasagna|canelones|pasta seca|pasta fresca|tapas? de empanadas?|tapas? para empanadas?|tapas? de tarta|tapas? para tarta|pascualina|fajitas?|tortillas? de trigo|rapiditas|arroz|risotto|quinoa|cuscus|cous cous)\b/;

// 17. Bebidas sin Alcohol (después de Bebidas con Alcohol)
const SOFT_DRINKS_REGEX =
  /\b(?:gaseosa|coca cola|pepsi|sprite|fanta|seven up|7up|paso de los toros|schweppes|mirinda|manaos|cunnington|agua mineral|agua sin gas|agua con gas|agua saborizada|agua tonica|amargo terma|amargo blanco|terma|levite|aquarius|h2oh|villavicencio|eco de los andes|glaciar|bonaqua|soda|jugo|nectar|cepita|baggio|ades|citric|tang|clight|verao|isotonica|gatorade|powerade|energizante|red bull|monster|speed|kombucha|kefir|ice tea|te frio|limonada|pomelo 1 5|naranja 1 5|cola 2 25)\b/;

// 18. Panadería y Pastelería
const BAKERY_REGEX =
  /\b(?:pan lactal|pan de molde|pan integral|pan salvado|pan blanco|pan hamburguesa|pan pancho|pan rallado|rebozador|mignon|baguette|figazza|flautita|grisines|marineras|bizcochuelo|budin|magdalena|madalena|muffin|medialuna|factura|croissant|torta|tartaleta|pionono|pan dulce|rosca|pasteleria|panificado|prepizza|chipa|pan pita|pan arabe)\b/;

// 19. Desayuno y Merienda
const BREAKFAST_REGEX =
  /\b(?:cafe|nescafe|dolca|arlistan|cabrales|la virginia|capsulas? de cafe|te verde|te rojo|te negro|te de|te en hebras|te clasico|te boldo|te manzanilla|te tilo|hojas de te|infusion|infusiones|tisana|hierbas para|mate cocido|yerba|taragui|playadito|cbse|rosamonte|amanda|cruz de malta|mananita|canarias|cacao|nesquik|toddy|chocolatada en polvo|mermelada|dulce de leche|dulce de batata|dulce de membrillo|miel|jalea|mantequilla de mani|pasta de mani|cereales?|copos de maiz|avena|granola|muesli|tostadas?|tostaditas)\b/;

// 20. Verdulería y Frutería
const PRODUCE_REGEX =
  /\b(?:manzana roja|manzana verde|banana|naranja ombligo|mandarina|limon fresco|pera|uva|frutilla|palta|tomate redondo|papa negra|papa blanca|papa cepillada|batata|cebolla|ajo fresco|zanahoria|lechuga|espinaca|acelga|zapallo|calabaza|zapallito|berenjena|morron rojo|morron verde|pepino|brocoli|coliflor|rucula|radicheta|perejil|cebolla de verdeo|ensalada|verdura|fruta fresca|espinaca deshidratada)\b/;

// 21. Bazar y Hogar (excluye copa menstrual)
const HOME_BAZAAR_REGEX =
  /\b(?:taza|tazon|vaso|copa|jarra|termo|mate|bombilla|tupper|hermetico|bowl|plato|cubiertos?|cuchillo|tenedor|cuchara|azucarera|olla|sarten|cacerola|pava|fuente|molde|tabla de picar|colador|rallador|abrelatas|sacacorchos|vela|velas|sahumerio|difusor|aromatizante|percha|broche|pilas?|lampara|foco|alargue|cesto|canasto|organizador|botella deportiva|botella termica|fosforos?|bazar)\b/;

// 22. Almacén (básicos de despensa: harinas, azúcar, sal, especias, caldos, legumbres, semillas)
const PANTRY_REGEX =
  /\b(?:harina|harinas|premezcla|polenta|semola|almidon|maicena|fecula|levadura|polvo para hornear|bicarbonato|azucar|mascabo|edulcorante|stevia|sal fina|sal gruesa|sal marina|sal rosada|sal entre|especias?|condimento|pimienta|pimenton|oregano|comino|curcuma|curry|aji molido|nuez moscada|canela|clavo de olor|laurel|romero|tomillo|eneldo|bayas de enebro|sesamo|chia|lino|girasol pelado|amapola|semillas?|caldo|sopa|gelatina|flan en polvo|postre en polvo|esencia de vainilla|coco rallado|legumbres?|lentejas?|garbanzos?|porotos?|soja texturizada|alpiste|despensa|almacen|reposteria|levadura nutricional|sal)\b/;

/**
 * Clasifica determinísticamente un producto en uno de los 20 sectores canónicos,
 * o devuelve `null` si no pertenece a la taxonomía (ej. tabaco, papelillos, encendedores, electro).
 */
export function classifyProductSector(
  input: SectorClassificationInput
): CatalogSectorSlug | null {
  const titleNorm = norm(input.title);
  const brandNorm = norm(input.brand ?? "");
  const catNorm = norm(
    [input.category ?? "", ...(input.rawCategories ?? [])].join(" ")
  );
  const merchantNorm = norm(input.merchantName ?? "");

  if (!titleNorm && !catNorm) return null;

  // 0. Exclusiones explícitas para no contaminar sectores
  if (EXCLUDED_NON_GROCERY_REGEX.test(titleNorm)) {
    return null;
  }

  const combinedTitleBrand = `${titleNorm} ${brandNorm}`.trim();
  const combinedAll = `${titleNorm} ${brandNorm} ${catNorm}`.trim();
  const hasFoodCategoryHint = FOOD_CATEGORY_HINT_REGEX.test(catNorm);

  // 1. Mascotas (prioridad máxima sobre snacks/almacén)
  if (
    PET_STORE_REGEX.test(merchantNorm) ||
    /\bmascotas?\b/.test(catNorm) ||
    PET_REGEX.test(combinedTitleBrand)
  ) {
    return "mascotas";
  }

  // 2. Bebés y Pañales (antes que Perfumería y Lácteos; excluye galletitas "panal" y pañales para adultos)
  if (
    !/\b(?:galletitas?|galletas?|adultos?|plenitud)\b/.test(titleNorm) &&
    BABY_REGEX.test(combinedAll)
  ) {
    return "bebes-y-panales";
  }

  // 3. Alcohol medicinal / en gel (ANTES de Bebidas con Alcohol)
  if (MEDICINAL_ALCOHOL_REGEX.test(titleNorm)) {
    return "perfumeria-y-aseo";
  }

  // 4. Bebidas con Alcohol (antes que Bebidas sin Alcohol; excluir vinagre/aceto)
  if (
    !/\b(?:vinagre|aceto)\b/.test(titleNorm) &&
    ALCOHOL_REGEX.test(combinedTitleBrand)
  ) {
    return "bebidas-con-alcohol";
  }

  // 5. Descartables y Embalaje (antes que Limpieza y Perfumería; excluir papel higiénico)
  if (
    !/\bpapel higienico\b/.test(titleNorm) &&
    DISPOSABLES_REGEX.test(combinedTitleBrand)
  ) {
    return "descartables-y-embalaje";
  }

  // 6. Perfumería y Aseo — reglas compuestas inequívocas (copa menstrual, pasta dental,
  //    cremas/leches/aceites cosméticos, sales de baño, esponja de baño, jabón de tocador/manos)
  if (PERSONAL_CARE_EXPLICIT_REGEX.test(titleNorm)) {
    return "perfumeria-y-aseo";
  }

  // 7. Limpieza del Hogar (jabón ropa/en polvo/pan/blanco/platos, esponja cocina/acero, lavandina, detergente)
  if (CLEANING_REGEX.test(titleNorm) || /\blimpieza\b/.test(catNorm)) {
    return "limpieza-del-hogar";
  }

  // 7b. Jabón líquido/barra y desodorante personal que no cayeron en Limpieza
  if (PERSONAL_CARE_SOAP_AND_DEO_REGEX.test(titleNorm)) {
    return "perfumeria-y-aseo";
  }

  // 7c. Perfumería / suplementos por categoría o término compuesto (NUNCA si la categoría de origen es alimento/harina)
  if (
    !hasFoodCategoryHint &&
    (PERSONAL_CARE_SUPPLEMENTS_REGEX.test(titleNorm) ||
      /\b(?:perfumeria|cuidado personal|higiene personal|dermocosmetica|cuidado capilar|cuidado bucal)\b/.test(
        catNorm
      ))
  ) {
    return "perfumeria-y-aseo";
  }

  // 8. Congelados
  if (FROZEN_REGEX.test(combinedAll)) {
    return "congelados";
  }

  // 9. Harinas de almacén (harina de trigo, leudante, integral, avena, almendras, arroz, arvejas, quinoa, pastelería)
  if (
    !NOT_FLOUR_ITEM_REGEX.test(titleNorm) &&
    (FLOUR_PANTRY_REGEX.test(titleNorm) || /\bharinas?\b/.test(catNorm))
  ) {
    return "almacen";
  }

  // 10. Aceites comestibles y Aderezos (después de aceites cosméticos; antes de Lácteos por "aceite en aerosol manteca")
  if (OILS_CONDIMENTS_REGEX.test(combinedTitleBrand)) {
    return "aceites-y-aderezos";
  }

  // 11. Quesos y Fiambres (excluir galletitas/snacks sabor queso o categoría Snacks)
  if (
    !NOT_CHEESE_DELI_REGEX.test(titleNorm) &&
    !/\bsnacks?\b/.test(catNorm) &&
    CHEESE_DELI_REGEX.test(combinedTitleBrand)
  ) {
    return "quesos-y-fiambres";
  }

  // 12. Lácteos y Huevos (excluir dulce de leche, galletitas, chocolates y fideos al huevo)
  if (
    !/\b(?:dulce de leche|chocolate|chocolatin|alfajor|galletitas?|galletas?|caramelo|bombon|turron|barra|fideos?|spaghetti|tallarin|tallarines|pasta|al huevo|con huevo)\b/.test(
      titleNorm
    ) &&
    DAIRY_EGGS_REGEX.test(combinedTitleBrand)
  ) {
    return "lacteos-y-huevos";
  }

  // 13. Carnicería y Pollería (excluir caldos/sopas/snacks sabor pollo o carne)
  if (
    !/\b(?:caldo|sopa|snack|roll crocante|salsa|condimento)\b/.test(titleNorm) &&
    MEAT_POULTRY_REGEX.test(combinedTitleBrand)
  ) {
    return "carniceria-y-polleria";
  }

  // 14. Conservas y Enlatados
  if (CANNED_REGEX.test(combinedTitleBrand)) {
    return "conservas-y-enlatados";
  }

  // 15. Galletitas y Snacks (antes que Pastas/Arroz para galletitas de arroz y antes que Desayuno para barritas/alfajores)
  if (
    SNACKS_COOKIES_REGEX.test(combinedTitleBrand) ||
    /\b(?:galletitas|golosinas|chocolates|snacks|caramelos|bombones|gomitas)\b/.test(
      catNorm
    )
  ) {
    return "galletitas-y-snacks";
  }

  // 16. Pastas y Arroz
  if (
    PASTA_RICE_REGEX.test(combinedTitleBrand) ||
    /\bpastas\b/.test(catNorm)
  ) {
    return "pastas-y-arroz";
  }

  // 17. Bebidas sin Alcohol
  if (SOFT_DRINKS_REGEX.test(combinedTitleBrand)) {
    return "bebidas-sin-alcohol";
  }

  // 18. Panadería y Pastelería
  if (
    BAKERY_REGEX.test(combinedTitleBrand) ||
    /\b(?:pasteleria|panificados)\b/.test(catNorm)
  ) {
    return "panaderia-y-pasteleria";
  }

  // 19. Desayuno y Merienda
  if (
    BREAKFAST_REGEX.test(combinedTitleBrand) ||
    /\b(?:desayuno|granola|yerbas|infusiones)\b/.test(catNorm)
  ) {
    return "desayuno-y-merienda";
  }

  // 20. Verdulería y Frutería
  if (PRODUCE_REGEX.test(combinedTitleBrand)) {
    return "verduleria-y-fruteria";
  }

  // 21. Bazar y Hogar (excluye copa menstrual)
  if (
    !/\bcopa menstrual\b/.test(titleNorm) &&
    HOME_BAZAAR_REGEX.test(combinedTitleBrand)
  ) {
    return "bazar-y-hogar";
  }

  // 22. Almacén (básicos de despensa)
  if (PANTRY_REGEX.test(combinedAll)) {
    return "almacen";
  }

  return null;
}
