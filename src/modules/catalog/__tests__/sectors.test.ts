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
});
