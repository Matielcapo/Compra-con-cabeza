import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  CATALOG_SECTORS,
  classifyProductSector,
  getSectorBySlug,
  isValidSectorSlug,
} from "../sectors";

const EXPECTED_SLUGS = [
  "almacen",
  "bebidas-sin-alcohol",
  "bebidas-con-alcohol",
  "lacteos-y-huevos",
  "quesos-y-fiambres",
  "carniceria-y-polleria",
  "verduleria-y-fruteria",
  "panaderia-y-pasteleria",
  "congelados",
  "desayuno-y-merienda",
  "galletitas-y-snacks",
  "pastas-y-arroz",
  "aceites-y-aderezos",
  "conservas-y-enlatados",
  "limpieza-del-hogar",
  "perfumeria-y-aseo",
  "bebes-y-panales",
  "mascotas",
  "bazar-y-hogar",
  "descartables-y-embalaje",
] as const;

test("CATALOG_SECTORS defines exactly 20 sectors in the canonical order", () => {
  assert.equal(CATALOG_SECTORS.length, 20);
  const actualSlugs = CATALOG_SECTORS.map((s) => s.slug);
  assert.deepEqual(actualSlugs, [...EXPECTED_SLUGS]);

  const uniqueSlugs = new Set(actualSlugs);
  assert.equal(uniqueSlugs.size, 20);

  CATALOG_SECTORS.forEach((sector, index) => {
    assert.equal(sector.number, String(index + 1).padStart(2, "0"));
    assert.equal(sector.iconPath, `/sectors/${sector.slug}.svg`);
    assert.equal(isValidSectorSlug(sector.slug), true);
    assert.equal(getSectorBySlug(sector.slug)?.label, sector.label);
  });

  assert.equal(isValidSectorSlug("invalido"), false);
  assert.equal(isValidSectorSlug(null), false);
  assert.equal(getSectorBySlug("invalido"), null);
});

test("all 20 local SVG icons exist, are lightweight, and contain no embedded text or external images", () => {
  const sectorsDir = path.resolve(process.cwd(), "public", "sectors");
  assert.equal(fs.existsSync(sectorsDir), true, "public/sectors directory must exist");

  for (const sector of CATALOG_SECTORS) {
    const filePath = path.join(sectorsDir, `${sector.slug}.svg`);
    assert.equal(
      fs.existsSync(filePath),
      true,
      `Missing SVG icon for ${sector.slug}`
    );

    const stat = fs.statSync(filePath);
    assert.ok(
      stat.size > 100 && stat.size < 6 * 1024,
      `SVG ${sector.slug}.svg has unexpected size: ${stat.size} bytes`
    );

    const content = fs.readFileSync(filePath, "utf8");
    assert.ok(
      content.includes("<svg") && content.includes('viewBox="0 0 120 84"'),
      `SVG ${sector.slug}.svg must have viewBox="0 0 120 84"`
    );
    assert.equal(
      /<text[\s>]/i.test(content),
      false,
      `SVG ${sector.slug}.svg must not contain <text> elements`
    );
    assert.equal(
      /<image[\s>]/i.test(content),
      false,
      `SVG ${sector.slug}.svg must not contain <image> elements`
    );
    assert.equal(
      /https?:\/\//i.test(content.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "")),
      false,
      `SVG ${sector.slug}.svg must not reference external URLs`
    );
  }
});

test("classifyProductSector disambiguates overlapping grocery categories deterministically", () => {
  // Mascotas antes de galletitas / almacén
  assert.equal(
    classifyProductSector({ title: "Snack Dental Pedigree Dentastix Perro Mediano" }),
    "mascotas"
  );
  assert.equal(
    classifyProductSector({ title: "Alimento Pro Plan Adulto 15 Kg", merchantName: "Nutrican" }),
    "mascotas"
  );

  // Bebés antes de perfumería
  assert.equal(
    classifyProductSector({ title: "Pañales Pampers Confort Sec G x 36" }),
    "bebes-y-panales"
  );
  assert.equal(
    classifyProductSector({ title: "Toallitas Húmedas Bebé Huggies x 48" }),
    "bebes-y-panales"
  );

  // Bebidas con alcohol vs sin alcohol vs vinagre de vino
  assert.equal(
    classifyProductSector({ title: "Vino Tinto Malbec Rutini 750 Ml" }),
    "bebidas-con-alcohol"
  );
  assert.equal(
    classifyProductSector({ title: "Cerveza IPA Patagonia Lata 410 Ml" }),
    "bebidas-con-alcohol"
  );
  assert.equal(
    classifyProductSector({ title: "Vinagre de Vino Menoyo 500 Ml" }),
    "aceites-y-aderezos"
  );
  assert.equal(
    classifyProductSector({ title: "Gaseosa Coca Cola Sin Azúcar 2.25 L" }),
    "bebidas-sin-alcohol"
  );
  assert.equal(
    classifyProductSector({ title: "Agua Tónica Paso de los Toros 1.5 L" }),
    "bebidas-sin-alcohol"
  );

  // Papel higiénico vs descartables vs limpieza
  assert.equal(
    classifyProductSector({ title: "Papel Higiénico Higienol Doble Hoja x 4" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Rollo de Cocina Sussex 3 Unidades" }),
    "descartables-y-embalaje"
  );
  assert.equal(
    classifyProductSector({ title: "Bolsas de Residuos Consorcio 60x90" }),
    "descartables-y-embalaje"
  );
  assert.equal(
    classifyProductSector({ title: "Lavandina Ayudín Clásica 2 L" }),
    "limpieza-del-hogar"
  );

  // Aceite cosmético vs aceite de cocina
  assert.equal(
    classifyProductSector({ title: "Aceite de Jojoba Puro 30 Ml", rawCategories: ["Cosmética Natural"] }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Aceite de Girasol Natura 1.5 L" }),
    "aceites-y-aderezos"
  );

  // Dulce de leche vs leche
  assert.equal(
    classifyProductSector({ title: "Dulce de Leche La Serenísima Clásico 400 g" }),
    "desayuno-y-merienda"
  );
  assert.equal(
    classifyProductSector({ title: "Leche Entera La Serenísima Sachet 1 L" }),
    "lacteos-y-huevos"
  );

  // Galletitas de arroz vs arroz / fideos
  assert.equal(
    classifyProductSector({ title: "Galletitas de Arroz Gallo Snacks Dulces 100 g" }),
    "galletitas-y-snacks"
  );
  assert.equal(
    classifyProductSector({ title: "Arroz Gallo Oro 1 Kg" }),
    "pastas-y-arroz"
  );
  assert.equal(
    classifyProductSector({ title: "Fideos Matarazzo Dedalito 500 g" }),
    "pastas-y-arroz"
  );

  // No forzados (tabaco / parafernalia / electro grande -> null)
  assert.equal(
    classifyProductSector({ title: "Tabaco Red Field Vainilla 30 g" }),
    null
  );
  assert.equal(
    classifyProductSector({ title: "Papel Para Armar Smoking Red" }),
    null
  );
  assert.equal(
    classifyProductSector({ title: "Encendedor Clipper Clásico" }),
    null
  );
  assert.equal(
    classifyProductSector({ title: "Anafe a Gas Whirlpool 4 Hornallas" }),
    null
  );
  assert.equal(
    classifyProductSector({ title: "Harina De Hueso 1kg" }),
    null
  );
});

test("classifyProductSector prevents polysemic collisions (copa menstrual, harina, pasta dental, cremas, alcohol, jabones, esponjas)", () => {
  // Copa menstrual vs copa de bazar
  assert.equal(
    classifyProductSector({ title: "Copa Menstrual Hipoalergénica Evacopa Talle 1" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Toallitas Femeninas Always Nocturna x 8" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Protector Diario Carefree x 40" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Copa Agua Fiore 400ml" }),
    "bazar-y-hogar"
  );

  // Harinas siempre en Almacén (nunca en Perfumería, Pastas, Snacks, Conservas ni Panadería)
  assert.equal(
    classifyProductSector({
      title: "Harina Leudante Pureza 1 Kg Con Vitaminas",
      rawCategories: ["Almacén", "Harinas"],
    }),
    "almacen"
  );
  assert.equal(
    classifyProductSector({ title: "Harina De Almendras 200 g" }),
    "almacen"
  );
  assert.equal(
    classifyProductSector({ title: "Harina de Arroz Sin TACC 500 g" }),
    "almacen"
  );
  assert.equal(
    classifyProductSector({ title: "Harina de Avena Sin Gluten 350 g" }),
    "almacen"
  );
  assert.equal(
    classifyProductSector({ title: "Harina de Arvejas 450 g" }),
    "almacen"
  );
  assert.equal(
    classifyProductSector({ title: "Harina Chacabuco Especial Pastelería 1kg" }),
    "almacen"
  );

  // Snacks sabor queso no caen en Quesos y Fiambres
  assert.equal(
    classifyProductSector({
      title: "Tubitos de harina de maíz sabor queso 3D mega queso 43 g.",
      rawCategories: ["Almacén", "Snacks"],
    }),
    "galletitas-y-snacks"
  );

  // Pasta/crema dental, cremas cosméticas, leches corporales, aceites cosméticos
  assert.equal(
    classifyProductSector({ title: "Pasta Dental Colgate Triple Acción 90 g" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Crema de Enjuague Sedal Ceramidas 340 ml" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Crema Corporal Nivea Soft 200 ml" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Leche Corporal Hidratante Dermaglós 200 ml" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Leche Limpiadora Desmaquillante 150 ml" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Aceite Corporal Bronceador Zanahoria 200 ml" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Aceite para Bebé Johnson's 200 ml" }),
    "bebes-y-panales"
  );
  assert.equal(
    classifyProductSector({ title: "Aceite en aerosol Mamá Cocina manteca con harina 150 g." }),
    "aceites-y-aderezos"
  );

  // Alcohol medicinal vs bebida alcohólica
  assert.equal(
    classifyProductSector({ title: "Alcohol en Gel 250 ml" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Alcohol Etílico 96° Porta 500 ml" }),
    "perfumeria-y-aseo"
  );

  // Sales de baño vs sal de cocina
  assert.equal(
    classifyProductSector({ title: "Sales de Baño Lavanda 500 g" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Sal Fina Celusal Paquete 500 g" }),
    "almacen"
  );

  // Esponjas y jabones (aseo personal vs limpieza del hogar)
  assert.equal(
    classifyProductSector({ title: "Esponja de Baño Vegetal Exfoliante" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Esponja de Cocina Mortimer Acero x 2" }),
    "limpieza-del-hogar"
  );
  assert.equal(
    classifyProductSector({ title: "Jabón de Tocador Dove Original 90 g" }),
    "perfumeria-y-aseo"
  );
  assert.equal(
    classifyProductSector({ title: "Jabón Líquido para Ropa Skip 3 L" }),
    "limpieza-del-hogar"
  );
  assert.equal(
    classifyProductSector({ title: "Jabón Blanco en Pan Federal 200 g" }),
    "limpieza-del-hogar"
  );

  // Micro-colisiones adicionales detectadas en auditoría de muestras reales
  assert.equal(
    classifyProductSector({ title: "Fideos al huevo Lucchetti spaghetti 500 g." }),
    "pastas-y-arroz"
  );
  assert.equal(
    classifyProductSector({ title: "Galletitas Okebon Panal Coco 222g 16u" }),
    "galletitas-y-snacks"
  );
  assert.equal(
    classifyProductSector({ title: "Barras Arroz Egran 60gr" }),
    "galletitas-y-snacks"
  );
  assert.equal(
    classifyProductSector({ title: "Aceite Lubricante Puma Super Gd 15w-40 1 Lt" }),
    null
  );
});
