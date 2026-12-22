import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  CATALOG_SECTORS,
  classifyProductSector,
  classifyProductSectorAndSubcategory,
  getSectorBySlug,
  getSubcategoryBySlug,
  isValidSectorSlug,
  isValidSubcategoryForSector,
  resolveSectorSlugAlias,
} from "../sectors";

const EXPECTED_SLUGS = [
  "harinas-y-reposteria",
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
  "pastas-arroz-y-legumbres",
  "aceites-y-condimentos",
  "conservas-y-enlatados",
  "limpieza-del-hogar",
  "salud-e-higiene",
  "mascotas",
  "bazar-y-hogar",
  "descartables-y-embalaje",
] as const;

test("CATALOG_SECTORS defines exactly 19 sectors and 97 subcategories without 'almacen'", () => {
  assert.equal(CATALOG_SECTORS.length, 19);
  const totalSubcategories = CATALOG_SECTORS.reduce(
    (acc, s) => acc + s.subcategories.length,
    0
  );
  assert.equal(totalSubcategories, 97);
  const actualSlugs = CATALOG_SECTORS.map((s) => s.slug);
  assert.deepEqual(actualSlugs, [...EXPECTED_SLUGS]);
  assert.equal(isValidSectorSlug("almacen"), false);
  assert.equal(isValidSectorSlug("perfumeria-y-aseo"), false);
  assert.equal(isValidSectorSlug("bebes-y-panales"), false);
  assert.equal(resolveSectorSlugAlias("perfumeria-y-aseo"), "salud-e-higiene");
  assert.equal(resolveSectorSlugAlias("bebes-y-panales"), "salud-e-higiene");
  assert.equal(resolveSectorSlugAlias("salud-e-higiene"), "salud-e-higiene");
  assert.equal(resolveSectorSlugAlias("invalido"), null);

  const uniqueSlugs = new Set(actualSlugs);
  assert.equal(uniqueSlugs.size, 19);

  CATALOG_SECTORS.forEach((sector, index) => {
    assert.equal(sector.number, String(index + 1).padStart(2, "0"));
    assert.equal(sector.iconPath, `/sectors/${sector.slug}.svg`);
    assert.equal(isValidSectorSlug(sector.slug), true);
    assert.equal(getSectorBySlug(sector.slug)?.label, sector.label);
    assert.ok(sector.subcategories.length >= 3);

    const subSlugs = new Set(sector.subcategories.map((sub) => sub.slug));
    assert.equal(subSlugs.size, sector.subcategories.length);
    for (const sub of sector.subcategories) {
      assert.equal(isValidSubcategoryForSector(sector.slug, sub.slug), true);
      assert.equal(getSubcategoryBySlug(sector.slug, sub.slug)?.label, sub.label);
    }
  });

  // Subcategoría cruzada de otro sector rechazada
  assert.equal(
    isValidSubcategoryForSector("harinas-y-reposteria", "higiene-intima"),
    false
  );
  assert.equal(isValidSectorSlug("invalido"), false);
  assert.equal(getSectorBySlug("invalido"), null);
});

test("all 19 local SVG icons exist, are lightweight (< 6 KB), and contain no <text>, <image>, or external URLs", () => {
  const sectorsDir = path.resolve(process.cwd(), "public", "sectors");
  assert.equal(fs.existsSync(sectorsDir), true);

  for (const sector of CATALOG_SECTORS) {
    const filePath = path.join(sectorsDir, `${sector.slug}.svg`);
    assert.equal(fs.existsSync(filePath), true, `Missing SVG for ${sector.slug}`);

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
    assert.equal(/<text[\s>]/i.test(content), false);
    assert.equal(/<image[\s>]/i.test(content), false);
    assert.equal(
      /https?:\/\//i.test(content.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "")),
      false
    );
  }
});

test("classifyProductSectorAndSubcategory disambiguates overlapping categories and polysemic collisions", () => {
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Copa Menstrual Hipoalergénica Evacopa Talle 1",
    }),
    { sector: "salud-e-higiene", subcategory: "higiene-intima" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Copa Agua Fiore 400ml" }),
    { sector: "bazar-y-hogar", subcategory: "cocina-y-utensilios" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Harina Leudante Pureza 1 Kg Con Vitaminas",
      rawCategories: ["Almacén", "Harinas"],
    }),
    { sector: "harinas-y-reposteria", subcategory: "harinas-y-premezclas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Harina De Almendras 200 g" }),
    { sector: "harinas-y-reposteria", subcategory: "harinas-y-premezclas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Pasta Dental Colgate Triple Acción 90 g",
    }),
    { sector: "salud-e-higiene", subcategory: "cuidado-bucal" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Crema de Enjuague Sedal Ceramidas 340 ml",
    }),
    { sector: "salud-e-higiene", subcategory: "cabello" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Alcohol en Gel 250 ml" }),
    { sector: "salud-e-higiene", subcategory: "higiene-corporal-y-jabones" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Aceite Bronceador Cocoa Beach 250 cc",
    }),
    { sector: "salud-e-higiene", subcategory: "cuidado-facial-y-solar" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Snack Dental Pedigree Dentastix Perro Mediano",
    }),
    { sector: "mascotas", subcategory: "snacks-y-premios" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Sal Fina Celusal 500 g" }),
    { sector: "aceites-y-condimentos", subcategory: "especias-y-condimentos" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Papel Higiénico Higienol Doble Hoja x 4",
    }),
    { sector: "descartables-y-embalaje", subcategory: "papel-higienico" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Rollo de Cocina Sussex 3 Unidades",
    }),
    {
      sector: "descartables-y-embalaje",
      subcategory: "rollos-de-cocina-y-servilletas",
    }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Fideos al huevo Lucchetti spaghetti 500 g.",
    }),
    { sector: "pastas-arroz-y-legumbres", subcategory: "fideos-secos" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Galletitas Okebon Panal Coco 222g 16u",
    }),
    { sector: "galletitas-y-snacks", subcategory: "galletitas-dulces" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Aceite Lubricante Puma Super Gd 15w-40 1 Lt",
    }),
    { sector: "bazar-y-hogar", subcategory: "automotor-y-ferreteria" }
  );
  assert.equal(
    classifyProductSector({ title: "Tabaco Red Field Vainilla 30 g" }),
    null
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Harina De Hueso 1kg" }),
    { sector: "bazar-y-hogar", subcategory: "jardin-y-fertilizantes" }
  );

  // Suplementos y fitness (incluye los 4 casos que antes caían en verdulería)
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Proteina Whey Star Nutrition Banana 1 Kg",
    }),
    { sector: "salud-e-higiene", subcategory: "suplementos-y-fitness" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Star Nutrition Frutilla 908 g",
    }),
    { sector: "salud-e-higiene", subcategory: "suplementos-y-fitness" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Espinaca 50gs Organikal",
    }),
    { sector: "salud-e-higiene", subcategory: "suplementos-y-fitness" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Remolacha 50gs Organikal",
    }),
    { sector: "salud-e-higiene", subcategory: "suplementos-y-fitness" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Barra Proteica ENA Chocolate 46 g",
    }),
    { sector: "salud-e-higiene", subcategory: "suplementos-y-fitness" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Levadura de Cerveza en Polvo Natufarma 100 g",
    }),
    { sector: "salud-e-higiene", subcategory: "suplementos-y-fitness" }
  );

  // Nuevas subcategorías consolidadas de bazar-y-hogar (5)
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Cuaderno Universitario Rayado 80 Hojas",
    }),
    { sector: "bazar-y-hogar", subcategory: "juguetes-y-tiempo-libre" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Agua Desmineralizada 1 Lt",
    }),
    { sector: "bazar-y-hogar", subcategory: "automotor-y-ferreteria" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Pelota Inflable Infantil",
    }),
    { sector: "bazar-y-hogar", subcategory: "juguetes-y-tiempo-libre" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Toallon de Algodon 500 g",
    }),
    { sector: "bazar-y-hogar", subcategory: "organizacion-y-hogar" }
  );

  // Casos trampa endurecidos para expansión a 25k
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Gaseosa 7Up Sin Azucar 2.25 Lt",
    }),
    { sector: "bebidas-sin-alcohol", subcategory: "gaseosas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Atun Lomitos en Aceite La Campagnola 170 g",
    }),
    { sector: "conservas-y-enlatados", subcategory: "atun-y-pescados" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Tostadas de Arroz Sin Sal Riera 120 g",
    }),
    { sector: "panaderia-y-pasteleria", subcategory: "tostadas-y-grisines" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Shampoo Elvive Colageno Lifter 400 ml",
    }),
    { sector: "salud-e-higiene", subcategory: "cabello" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Jabon Liquido Baby Dove Humectacion Enriquecida 200 ml",
    }),
    { sector: "salud-e-higiene", subcategory: "higiene-y-cuidado-bebe" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Mate Cocido Taragui 25 Saquitos",
    }),
    { sector: "desayuno-y-merienda", subcategory: "te-e-infusiones" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Cerveza Heineken 0.0 Sin Alcohol 473 ml",
    }),
    { sector: "bebidas-con-alcohol", subcategory: "cervezas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Harina integral Pureza con levadura pizza 1 kg",
    }),
    { sector: "harinas-y-reposteria", subcategory: "harinas-y-premezclas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Queso Fundido Adler Con Salame 100 G",
    }),
    { sector: "quesos-y-fiambres", subcategory: "quesos-blandos-y-untables" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Pasta Multicereal Con Chia Wakas 250 Gr",
    }),
    { sector: "pastas-arroz-y-legumbres", subcategory: "fideos-secos" }
  );

  // 7+ trampas nuevas auditadas post-27k
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Vino Tinto Malbec 750 Ml Perro Callejero",
    }),
    { sector: "bebidas-con-alcohol", subcategory: "vinos" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Champagne Brut Impérial Moet & Chandon 750 ml",
    }),
    { sector: "bebidas-con-alcohol", subcategory: "espumantes-y-sidras" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Galleta de Arroz Cuadrada Arrozen 150 g",
    }),
    { sector: "galletitas-y-snacks", subcategory: "crackers-y-saladas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Bebida Hidratante Suerox Frutilla Kiwi 630 ml",
    }),
    { sector: "bebidas-sin-alcohol", subcategory: "isotonicas-y-energizantes" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Agua Mineral con Gas Perrier Frutilla 330 ml",
    }),
    { sector: "bebidas-sin-alcohol", subcategory: "aguas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Bebida Lactea La Serenisima Frutilla 1 L",
    }),
    { sector: "lacteos-y-huevos", subcategory: "leches" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Lomo Ahumado a la Pimienta Paladini 150 g",
    }),
    { sector: "quesos-y-fiambres", subcategory: "fiambres" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Queso Saborizado al Oregano y Pesto 200 g",
    }),
    { sector: "quesos-y-fiambres", subcategory: "quesos-semiduros-y-duros" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Duraznos En Mitades Copa De Oro 820 g",
    }),
    { sector: "conservas-y-enlatados", subcategory: "verduras-en-conserva" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Jabón Bicarbonato de Sodio 100 gr",
    }),
    { sector: "salud-e-higiene", subcategory: "higiene-corporal-y-jabones" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Queso Proteina La Serenisima 300 g",
    }),
    { sector: "quesos-y-fiambres", subcategory: "quesos-semiduros-y-duros" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Barras Proteicas Zafran Chocolate 45 g",
    }),
    { sector: "galletitas-y-snacks", subcategory: "barras-de-cereal" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Fórmula Hipoalergénica Neocate LCP 400 g",
    }),
    { sector: "salud-e-higiene", subcategory: "alimentacion-y-formulas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Cucha Casa Plastica Perro Grande",
    }),
    { sector: "mascotas", subcategory: "accesorios-mascotas" }
  );
  assert.equal(
    classifyProductSector({
      title: "Balanza Vet Uso Veterinario Kretz 150 kg",
    }),
    null
  );
  assert.equal(
    classifyProductSector({
      title: "Arenero Autolimpiante Gadnic Gatos",
    }),
    null
  );

  // Casos nuevos auditados en Tanda 3 / Fase 6C
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Leche Uat Descremada La Serenisima Liviana 1 L",
    }),
    { sector: "lacteos-y-huevos", subcategory: "leches" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Gel Dental Colgate Triple Accion 70 g",
    }),
    { sector: "salud-e-higiene", subcategory: "cuidado-bucal" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Crema para Batir La Serenisima Chantilly 200 ml",
    }),
    { sector: "lacteos-y-huevos", subcategory: "manteca-crema-y-margarina" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Tomate Cherry Bandeja 250 g",
    }),
    { sector: "verduleria-y-fruteria", subcategory: "verduras-y-hortalizas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Te Boldo La Virginia 25 Saquitos",
    }),
    { sector: "desayuno-y-merienda", subcategory: "te-e-infusiones" }
  );
  assert.equal(
    classifyProductSector({
      title: "Ropa Blanca Ayudin Bebe 1 L",
      rawCategories: ["Limpieza", "Lavado"],
    }),
    "limpieza-del-hogar"
  );
  assert.equal(
    classifyProductSector({
      title: "Limpiador Liquido Poett Seda-Bebe 900 ml",
    }),
    "limpieza-del-hogar"
  );
  assert.equal(
    classifyProductSector({
      title: "Papas Fritas Lays Miel y Mostaza 134 g",
    }),
    "galletitas-y-snacks"
  );

  // Casos frescos de Carnicería/Pollería y Verdulería/Frutería (sin mezclar congelados/fiambres/huevos/frutos secos)
  assert.equal(
    classifyProductSector({
      title: "Bondiola de Cerdo x Kg",
      rawCategories: ["Carnes", "Carne de Cerdo"],
    }),
    "carniceria-y-polleria"
  );
  assert.equal(
    classifyProductSector({
      title: "Bola de Lomo Novillito Estancias Coto x Kg",
      rawCategories: ["Carnicería", "Carne Vacuna"],
    }),
    "carniceria-y-polleria"
  );
  assert.equal(
    classifyProductSector({
      title: "Zapallo Anco x Kg",
      rawCategories: ["Frutas y Verduras", "Verduras"],
    }),
    "verduleria-y-fruteria"
  );
  assert.equal(
    classifyProductSector({
      title: "Huevos Blancos Grandes x 12 u",
      rawCategories: ["Frutas y Verduras", "Huevos"],
    }),
    "lacteos-y-huevos"
  );
  assert.equal(
    classifyProductSector({
      title: "Almendras Peladas 200 g",
      rawCategories: ["Frutas y Verduras", "Frutas Secas y Desecadas"],
    }),
    "galletitas-y-snacks"
  );

  // Prioridades Paso 2: postres-lacteos, bebidas-vegetales, polenta-y-semola, pizzas-y-comidas, ensaladas/hierbas, panales
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Postre Danette Dulce de Leche 95 g" }),
    { sector: "lacteos-y-huevos", subcategory: "postres-lacteos" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Postre Serenito Chocolate 100 g" }),
    { sector: "lacteos-y-huevos", subcategory: "postres-lacteos" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Flan Ser Dulce de Leche 100 g" }),
    { sector: "lacteos-y-huevos", subcategory: "postres-lacteos" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Postre en Polvo Royal Frutilla 75 g" }),
    { sector: "harinas-y-reposteria", subcategory: "reposteria-y-coberturas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Bebida Vegetal Silk Almendra Sin Azúcar 1 L" }),
    { sector: "lacteos-y-huevos", subcategory: "bebidas-vegetales" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "NotMilk Chocolate 1 L" }),
    { sector: "lacteos-y-huevos", subcategory: "bebidas-vegetales" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Ades Bebida de Soja Original 1 L" }),
    { sector: "lacteos-y-huevos", subcategory: "bebidas-vegetales" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Crema Corporal Silk Almendras 200 ml" }),
    { sector: "salud-e-higiene", subcategory: "higiene-corporal-y-jabones" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Polenta Harina de Maíz Prestopronta 500 g" }),
    { sector: "pastas-arroz-y-legumbres", subcategory: "polenta-y-semola" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Fideos Spaghetti de Semolín Matarazzo 500 g" }),
    { sector: "pastas-arroz-y-legumbres", subcategory: "fideos-secos" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Lasagna Bolognesa Congelada 400 g" }),
    { sector: "congelados", subcategory: "pizzas-y-comidas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Mix de Hojas Verdes Lavadas 150 g",
      rawCategories: ["Frutas y Verduras", "Verduras"],
    }),
    { sector: "verduleria-y-fruteria", subcategory: "ensaladas-listas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Rúcula Fresca Bandeja 100 g",
      rawCategories: ["Frutas y Verduras", "Verduras"],
    }),
    { sector: "verduleria-y-fruteria", subcategory: "hierbas-frescas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Pastillas de Menta Tic Tac 16 g" }),
    { sector: "galletitas-y-snacks", subcategory: "chocolates-y-golosinas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Pañales para Adultos Nonisec G x 16 u" }),
    { sector: "salud-e-higiene", subcategory: "panales" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "POSTRE BON O BON REGULAR X220G" }),
    { sector: "galletitas-y-snacks", subcategory: "chocolates-y-golosinas" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({
      title: "Protector De Camas Nonisec Grande 60 X 90cm",
      rawCategories: ["Higiene Personal"],
    }),
    { sector: "salud-e-higiene", subcategory: "higiene-corporal-y-jabones" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Salsa Lista Filetto Knorr 340 g" }),
    { sector: "conservas-y-enlatados", subcategory: "tomate-y-pure" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Salsa Pomarola Arcor 340 g" }),
    { sector: "conservas-y-enlatados", subcategory: "tomate-y-pure" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Polenta Presta Pronta 730 g" }),
    { sector: "pastas-arroz-y-legumbres", subcategory: "polenta-y-semola" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Duraznos en Almíbar Noel 820 g" }),
    { sector: "conservas-y-enlatados", subcategory: "verduras-en-conserva" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Rebozador Panko Sin TACC Naccato 300 g" }),
    { sector: "harinas-y-reposteria", subcategory: "pan-rallado-y-rebozadores" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Rebozador Sturla Mezcla De Harinas Garbanzo 500g" }),
    { sector: "harinas-y-reposteria", subcategory: "pan-rallado-y-rebozadores" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Rebozador Crispy Mama Cocina 500 g" }),
    { sector: "harinas-y-reposteria", subcategory: "pan-rallado-y-rebozadores" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Rebozador para Horno Preferido 500 g" }),
    { sector: "harinas-y-reposteria", subcategory: "pan-rallado-y-rebozadores" }
  );
  assert.deepEqual(
    classifyProductSectorAndSubcategory({ title: "Pan Rallado Sin TACC Kapac 500 g" }),
    { sector: "harinas-y-reposteria", subcategory: "pan-rallado-y-rebozadores" }
  );
  // Negativos: milanesas, copos de maíz y premezclas dulces NO deben ir a pan-rallado-y-rebozadores
  assert.notEqual(
    classifyProductSectorAndSubcategory({ title: "Milanesa de Pollo Rebozada x kg" }).subcategory,
    "pan-rallado-y-rebozadores"
  );
  assert.notEqual(
    classifyProductSectorAndSubcategory({ title: "Copos de Maíz Sin Azúcar Granix 300 g" }).subcategory,
    "pan-rallado-y-rebozadores"
  );
  assert.notEqual(
    classifyProductSectorAndSubcategory({ title: "Premezcla Bizcochuelo Vainilla Exquisita 450 g" }).subcategory,
    "pan-rallado-y-rebozadores"
  );
});
