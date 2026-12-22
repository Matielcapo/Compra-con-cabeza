"use client";

import type { ReactNode } from "react";

interface SubcategoryIconProps {
  readonly slug: string;
  readonly fallbackSectorIconPath?: string;
}

const STROKE = "#334155";
const CREAM = "#f3efe4";
const SAND = "#dfbe8a";
const SLATE = "#9cb4c9";
const SAGE = "#b9cfb7";
const CLAY = "#dfb5a4";

function renderSubcategoryArt(slug: string): ReactNode | null {
  switch (slug) {
    // 01. Harinas y Repostería
    case "harinas-y-premezclas":
      return (
        <>
          <path d="M18 18h28l3 25a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4l3-25Z" fill={CREAM} />
          <path d="M22 18l-2-7h24l-2 7H22Z" fill={SAND} />
          <path d="M32 25v15M32 28l-4-2.5M32 32l4-2.5M32 36l-4-2.5" />
        </>
      );
    case "azucar-y-edulcorantes":
      return (
        <>
          <rect x="19" y="19" width="24" height="27" rx="5" fill={CREAM} />
          <rect x="23" y="13" width="16" height="6" rx="2" fill={SLATE} />
          <path d="M24 31h14M28 36h6" />
          <path d="M46 16l4 24" />
          <ellipse cx="46" cy="14" rx="3.5" ry="2" fill={SAND} />
        </>
      );
    case "pan-rallado-y-rebozadores":
      return (
        <>
          <path d="M13 29h38a19 19 0 0 1-38 0Z" fill={SLATE} />
          <path d="M17 29c3-8 10-12 15-12s12 4 15 12" fill={SAND} />
          <circle cx="27" cy="24" r="1.2" fill={STROKE} stroke="none" />
          <circle cx="34" cy="22" r="1.2" fill={STROKE} stroke="none" />
          <circle cx="38" cy="26" r="1.2" fill={STROKE} stroke="none" />
        </>
      );
    case "reposteria-y-coberturas":
      return (
        <>
          <path d="M15 34h26l-3 12H18l-3-12Z" fill={SAND} />
          <path d="M16 34c2-6 7-9 12-9s10 3 12 9" fill={CLAY} />
          <path d="M47 12v16M43 20c0 5 8 5 8 0s-8-8-4-8" fill="none" />
        </>
      );

    // 02. Bebidas sin Alcohol
    case "aguas":
      return (
        <>
          <rect x="24" y="16" width="16" height="30" rx="4" fill={SLATE} />
          <rect x="28" y="10" width="8" height="6" rx="1.5" fill={CREAM} />
          <path d="M24 27h16M24 34h16" />
        </>
      );
    case "gaseosas":
      return (
        <>
          <path d="M25 14h14l2 8v21a3 3 0 0 1-3 3H26a3 3 0 0 1-3-3V22l2-8Z" fill={CLAY} />
          <rect x="28" y="9" width="8" height="5" rx="1" fill={CREAM} />
          <rect x="23" y="25" width="18" height="9" fill={CREAM} />
        </>
      );
    case "jugos-y-polvo":
      return (
        <>
          <path d="M20 18h20v28H20V18Z" fill={SAND} />
          <path d="M20 18l5-7h10l5 7" fill={CREAM} />
          <circle cx="30" cy="32" r="5.5" fill={CLAY} />
          <path d="M44 12l-5 10" />
        </>
      );
    case "isotonicas-y-energizantes":
      return (
        <>
          <rect x="23" y="13" width="18" height="33" rx="3.5" fill={SLATE} />
          <path d="M33 21l-5 9h5l-2 8 6-10h-5l1-7Z" fill={SAND} />
        </>
      );
    case "aguas-saborizadas":
      return (
        <>
          <rect x="21" y="16" width="14" height="30" rx="4" fill={SAGE} />
          <rect x="25" y="10" width="6" height="6" rx="1" fill={CREAM} />
          <circle cx="43" cy="36" r="7" fill={SAND} />
          <path d="M43 29v14M36 36h14" opacity="0.6" />
        </>
      );

    // 03. Bebidas con Alcohol
    case "vinos":
      return (
        <>
          <path d="M22 22h10v24H22V22Z" fill={CLAY} />
          <path d="M25 10h4v12h-4V10Z" fill={CREAM} />
          <path d="M40 18h10l-1 10a4 4 0 0 1-8 0l-1-10Z" fill={CLAY} />
          <path d="M45 32v14M40 46h10" />
        </>
      );
    case "cervezas":
      return (
        <>
          <rect x="20" y="18" width="20" height="28" rx="3" fill={SAND} />
          <path d="M40 23h5a3 3 0 0 1 0 10h-5" />
          <path d="M19 18c0-4 4-6 7-5 2-3 7-3 9 0 3-1 6 1 6 5H19Z" fill={CREAM} />
        </>
      );
    case "aperitivos-y-fernet":
      return (
        <>
          <path d="M22 20h14l2 26H20l2-26Z" fill={SLATE} />
          <rect x="26" y="10" width="6" height="10" rx="1" fill={SAND} />
          <rect x="23" y="28" width="12" height="10" rx="1.5" fill={CREAM} />
        </>
      );
    case "espumantes-y-sidras":
      return (
        <>
          <path d="M21 22h10l2 24H19l2-24Z" fill={SAGE} />
          <rect x="24" y="10" width="4" height="12" fill={SAND} />
          <path d="M41 16h6l-1 15a2 2 0 0 1-4 0l-1-15Z" fill={CREAM} />
          <path d="M44 33v13M40 46h8" />
        </>
      );
    case "destilados-y-licores":
      return (
        <>
          <rect x="19" y="20" width="18" height="26" rx="3" fill={SAND} />
          <rect x="25" y="11" width="6" height="9" rx="1" fill={CREAM} />
          <path d="M41 31h10l-1.5 15h-7L41 31Z" fill={SLATE} />
        </>
      );

    // 04. Lácteos y Huevos
    case "leches":
      return (
        <>
          <path d="M21 19h22v27H21V19Z" fill={CREAM} />
          <path d="M21 19l5-8h12l5 8" fill={SLATE} />
          <path d="M21 28h22" />
        </>
      );
    case "bebidas-vegetales":
      return (
        <>
          <path d="M20 19h18v27H20V19Z" fill={CREAM} />
          <path d="M20 19l4-8h10l4 8" fill={SAGE} />
          <path d="M44 38c0-7 6-12 10-12 0 7-4 12-10 12Z" fill={SAGE} />
        </>
      );
    case "yogures":
      return (
        <>
          <path d="M20 20h24l-3 25H23l-3-25Z" fill={CREAM} />
          <rect x="18" y="16" width="28" height="4" rx="2" fill={SLATE} />
          <path d="M24 31c4 3 12 3 16 0" />
        </>
      );
    case "manteca-crema-y-margarina":
      return (
        <>
          <rect x="14" y="25" width="36" height="16" rx="3" fill={SAND} />
          <path d="M14 33h36M26 25v16" opacity="0.6" />
          <path d="M10 43h44" />
        </>
      );
    case "huevos":
      return (
        <>
          <ellipse cx="22" cy="27" rx="7" ry="9.5" fill={CREAM} />
          <ellipse cx="34" cy="25" rx="7" ry="9.5" fill={SAND} />
          <ellipse cx="44" cy="28" rx="7" ry="9.5" fill={CREAM} />
          <path d="M13 36h38l-3 9H16l-3-9Z" fill={SLATE} />
        </>
      );
    case "postres-lacteos":
      return (
        <>
          <path d="M18 32h28l-4 12H22l-4-12Z" fill={SAND} />
          <path d="M20 32c2-7 8-11 12-11s10 4 12 11" fill={CREAM} />
          <circle cx="32" cy="18" r="3" fill={CLAY} />
        </>
      );

    // 05. Quesos y Fiambres
    case "quesos-blandos-y-untables":
      return (
        <>
          <path d="M18 24h28l-3 20H21l-3-20Z" fill={CREAM} />
          <ellipse cx="32" cy="24" rx="14" ry="4" fill={SAND} />
          <path d="M26 35h12" />
        </>
      );
    case "quesos-semiduros-y-duros":
      return (
        <>
          <path d="M14 30l24-13 12 11v16H14V30Z" fill={SAND} />
          <circle cx="26" cy="36" r="2.5" fill={CREAM} />
          <circle cx="38" cy="38" r="2" fill={CREAM} />
          <circle cx="34" cy="29" r="1.8" fill={CREAM} />
        </>
      );
    case "fiambres":
      return (
        <>
          <ellipse cx="28" cy="30" rx="14" ry="10" fill={CLAY} />
          <ellipse cx="36" cy="32" rx="14" ry="10" fill={CREAM} />
          <ellipse cx="36" cy="32" rx="9" ry="6" fill={CLAY} />
        </>
      );

    // 06. Carnicería y Pollería
    case "carne-vacuna":
      return (
        <>
          <path d="M15 30c0-10 10-15 21-15 9 0 15 5 15 12 0 9-9 16-20 16-10 0-16-5-16-13Z" fill={CLAY} />
          <ellipse cx="28" cy="29" rx="5" ry="3.5" fill={CREAM} />
        </>
      );
    case "pollo-y-aves":
      return (
        <>
          <path d="M22 20c8-5 20-3 22 6 2 8-6 14-15 13l-8 5-4-4 5-7c-3-4-3-10 0-13Z" fill={SAND} />
          <circle cx="15" cy="41" r="2.5" fill={CREAM} />
        </>
      );
    case "cerdo":
      return (
        <>
          <rect x="14" y="20" width="36" height="20" rx="9" fill={CLAY} />
          <path d="M22 25h20M22 31h20M22 36h14" stroke={CREAM} />
        </>
      );
    case "pescados-y-mariscos":
      return (
        <>
          <path d="M14 29c7-9 20-11 30-2l8-6v16l-8-6c-10 9-23 7-30-2Z" fill={SLATE} />
          <circle cx="22" cy="27" r="1.5" fill={STROKE} stroke="none" />
        </>
      );

    // 07. Verdulería y Frutería
    case "frutas":
      return (
        <>
          <path d="M32 18c-8-1-14 5-14 14 0 9 6 14 14 14s14-5 14-14c0-9-6-15-14-14Z" fill={CLAY} />
          <path d="M32 18c0-4 2-6 5-7" />
          <path d="M33 14c4-3 8-2 9 1-3 2-6 2-9-1Z" fill={SAGE} />
        </>
      );
    case "verduras-y-hortalizas":
      return (
        <>
          <path d="M22 44l10-26 10 26H22Z" fill={SAND} />
          <path d="M32 18c-4-5-8-5-9-2M32 18c4-5 8-5 9-2M32 18v-7" stroke={SAGE} strokeWidth="2" />
          <path d="M27 31h10M25 37h14" opacity="0.6" />
        </>
      );
    case "hierbas-frescas":
      return (
        <>
          <path d="M32 45V16" />
          <path d="M32 36c-9 0-13-6-13-11 7 0 13 4 13 11Z" fill={SAGE} />
          <path d="M32 28c9 0 13-6 13-11-7 0-13 4-13 11Z" fill={SAGE} />
        </>
      );
    case "ensaladas-listas":
      return (
        <>
          <path d="M14 30h36a18 18 0 0 1-36 0Z" fill={CREAM} />
          <circle cx="24" cy="25" r="6" fill={SAGE} />
          <circle cx="34" cy="23" r="6.5" fill={SAGE} />
          <circle cx="42" cy="26" r="5" fill={CLAY} />
        </>
      );

    // 08. Panadería y Pastelería
    case "pan-de-molde-y-lactal":
      return (
        <>
          <path d="M16 24c0-6 7-10 16-10s16 4 16 10c0 2-1 4-3 5v16H19V29c-2-1-3-3-3-5Z" fill={SAND} />
          <path d="M23 26v14M32 26v14M41 26v14" opacity="0.55" />
        </>
      );
    case "pan-fresco":
      return (
        <>
          <path d="M12 35c0-10 9-17 20-17s20 7 20 17a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5Z" fill={SAND} />
          <path d="M23 22l4 8M33 20l4 8M42 23l3 7" />
        </>
      );
    case "tortas-y-budines":
      return (
        <>
          <rect x="16" y="26" width="32" height="18" rx="3" fill={SAND} />
          <path d="M16 32c4 3 8 3 12 0 4 3 8 3 12 0 3 2 6 2 8 0" fill={CREAM} />
          <path d="M32 16v10" />
          <circle cx="32" cy="14" r="2.2" fill={CLAY} />
        </>
      );
    case "tostadas-y-grisines":
      return (
        <>
          <rect x="15" y="21" width="22" height="23" rx="4" fill={SAND} />
          <path d="M43 16l4 28M49 18l3 26" strokeWidth="2.2" />
        </>
      );

    // 09. Congelados
    case "hamburguesas-y-rebozados":
      return (
        <>
          <path d="M16 27c0-7 7-11 16-11s16 4 16 11H16Z" fill={SAND} />
          <rect x="14" y="29" width="36" height="6" rx="3" fill={CLAY} />
          <path d="M17 37h30v4a4 4 0 0 1-4 4H21a4 4 0 0 1-4-4v-4Z" fill={SAND} />
        </>
      );
    case "papas-y-vegetales":
      return (
        <>
          <path d="M18 25h28l-3 21H21l-3-21Z" fill={CLAY} />
          <path d="M24 25V14M30 25V12M36 25V14M41 25V16" strokeWidth="2.4" />
        </>
      );
    case "pizzas-y-comidas":
      return (
        <>
          <path d="M32 13l18 32H14L32 13Z" fill={SAND} />
          <circle cx="32" cy="29" r="2.5" fill={CLAY} />
          <circle cx="26" cy="38" r="2.5" fill={CLAY} />
          <circle cx="38" cy="38" r="2.5" fill={CLAY} />
        </>
      );
    case "helados-y-postres":
      return (
        <>
          <path d="M23 29h18l-9 18-9-18Z" fill={SAND} />
          <circle cx="32" cy="22" r="9" fill={CREAM} />
          <circle cx="36" cy="18" r="5" fill={CLAY} />
        </>
      );

    // 10. Desayuno y Merienda
    case "yerba-mate":
      return (
        <>
          <path d="M20 22h24c2 9-2 22-12 22s-14-13-12-22Z" fill={SAGE} />
          <rect x="22" y="18" width="20" height="4" rx="1.5" fill={SAND} />
          <path d="M38 18l8-8" strokeWidth="2" />
        </>
      );
    case "cafe":
      return (
        <>
          <path d="M17 22h24v15a8 8 0 0 1-8 8h-8a8 8 0 0 1-8-8V22Z" fill={CREAM} />
          <path d="M41 26h5a4 4 0 0 1 0 8h-5" />
          <path d="M25 14c0 2 2 2 2 4M32 13c0 2 2 2 2 4" />
        </>
      );
    case "te-e-infusiones":
      return (
        <>
          <rect x="21" y="21" width="22" height="23" rx="3" fill={SAGE} />
          <path d="M32 21V12h12v7" />
          <rect x="41" y="19" width="6" height="6" rx="1" fill={SAND} />
        </>
      );
    case "cacao-y-chocolatadas":
      return (
        <>
          <rect x="19" y="16" width="26" height="30" rx="4" fill={CLAY} />
          <rect x="23" y="24" width="18" height="12" rx="2" fill={CREAM} />
          <path d="M26 30h12" />
        </>
      );
    case "mermeladas-miel-y-dulce":
      return (
        <>
          <rect x="19" y="19" width="26" height="26" rx="5" fill={SAND} />
          <rect x="22" y="13" width="20" height="6" rx="2" fill={CLAY} />
          <rect x="24" y="27" width="16" height="10" rx="2" fill={CREAM} />
        </>
      );
    case "cereales-avena-y-granolas":
      return (
        <>
          <path d="M14 29h36a18 18 0 0 1-36 0Z" fill={SLATE} />
          <circle cx="24" cy="25" r="3" fill={SAND} />
          <circle cx="32" cy="23" r="3" fill={SAND} />
          <circle cx="40" cy="25" r="3" fill={SAND} />
        </>
      );

    // 11. Galletitas y Snacks
    case "galletitas-dulces":
    case "crackers-y-saladas":
      return (
        <>
          <circle cx="28" cy="30" r="13" fill={SAND} />
          <circle cx="40" cy="32" r="10" fill={CREAM} />
          <circle cx="24" cy="26" r="1.5" fill={STROKE} stroke="none" />
          <circle cx="31" cy="33" r="1.5" fill={STROKE} stroke="none" />
          <circle cx="25" cy="35" r="1.5" fill={STROKE} stroke="none" />
        </>
      );
    case "alfajores-y-obleas":
      return (
        <>
          <ellipse cx="32" cy="24" rx="16" ry="6" fill={CLAY} />
          <path d="M16 24v12c0 3.3 7.2 6 16 6s16-2.7 16-6V24" fill={SAND} />
          <path d="M16 30c4 2.5 10 3.5 16 3.5s12-1 16-3.5" />
        </>
      );
    case "chocolates-y-golosinas":
      return (
        <>
          <rect x="18" y="14" width="28" height="32" rx="3" fill={CLAY} />
          <path d="M27 14v32M37 14v32M18 24h28M18 35h28" />
        </>
      );
    case "barras-de-cereal":
      return (
        <>
          <rect x="13" y="21" width="38" height="16" rx="4" fill={SAND} />
          <path d="M22 21v16M42 21v16" />
        </>
      );
    case "snacks-salados":
      return (
        <>
          <path d="M19 14h26l3 32H16l3-32Z" fill={SAND} />
          <path d="M22 24h20M21 36h22" />
        </>
      );
    case "frutos-secos-y-mix":
      return (
        <>
          <ellipse cx="25" cy="30" rx="8" ry="12" transform="rotate(-18 25 30)" fill={SAND} />
          <ellipse cx="39" cy="31" rx="8" ry="11" transform="rotate(20 39 31)" fill={CLAY} />
        </>
      );

    // 12. Pastas, Arroz y Legumbres
    case "fideos-secos":
      return (
        <>
          <path d="M18 44l10-30M26 44l6-30M34 44l2-30M42 44l-2-30" strokeWidth="2.2" />
          <rect x="16" y="28" width="32" height="8" rx="2" fill={SAND} />
        </>
      );
    case "pastas-frescas-y-tapas":
      return (
        <>
          <rect x="16" y="18" width="16" height="16" rx="3" fill={SAND} />
          <rect x="32" y="24" width="16" height="16" rx="3" fill={CREAM} />
        </>
      );
    case "arroz":
      return (
        <>
          <path d="M15 29h34a17 17 0 0 1-34 0Z" fill={SLATE} />
          <path d="M19 29c3-8 8-12 13-12s10 4 13 12" fill={CREAM} />
        </>
      );
    case "legumbres-secas":
      return (
        <>
          <circle cx="24" cy="28" r="7" fill={SAND} />
          <circle cx="38" cy="26" r="7" fill={CLAY} />
          <circle cx="32" cy="38" r="7" fill={SAGE} />
        </>
      );
    case "polenta-y-semola":
      return (
        <>
          <rect x="19" y="15" width="26" height="31" rx="3" fill={SAND} />
          <circle cx="32" cy="31" r="6" fill={CREAM} />
        </>
      );

    // 13. Aceites y Condimentos
    case "aceites":
      return (
        <>
          <path d="M24 22h16l2 24H22l2-24Z" fill={SAND} />
          <rect x="29" y="10" width="6" height="12" rx="1" fill={CREAM} />
          <circle cx="32" cy="35" r="4.5" fill={CREAM} />
        </>
      );
    case "vinagres-y-acetos":
      return (
        <>
          <path d="M23 21h18l1 25H22l1-25Z" fill={CLAY} />
          <rect x="29" y="11" width="6" height="10" rx="1" fill={CREAM} />
        </>
      );
    case "mayonesa-ketchup-y-mostaza":
    case "salsas-y-aderezos":
      return (
        <>
          <rect x="18" y="21" width="13" height="25" rx="4" fill={SAND} />
          <rect x="33" y="21" width="13" height="25" rx="4" fill={CLAY} />
          <path d="M22 21l2-7h1l2 7M37 21l2-7h1l2 7" fill={CREAM} />
        </>
      );
    case "especias-y-condimentos":
      return (
        <>
          <rect x="22" y="20" width="20" height="26" rx="4" fill={CREAM} />
          <rect x="24" y="14" width="16" height="6" rx="2" fill={SLATE} />
          <path d="M27 30h10M27 36h10" />
        </>
      );
    case "caldos-y-sopas":
      return (
        <>
          <rect x="16" y="22" width="32" height="20" rx="3" fill={SAND} />
          <path d="M26 22v20M38 22v20" />
        </>
      );

    // 14. Conservas y Enlatados
    case "tomate-y-pure":
    case "atun-y-pescados":
    case "verduras-en-conserva":
    case "aceitunas-y-encurtidos":
      return (
        <>
          <rect
            x="19"
            y="18"
            width="26"
            height="28"
            rx="3"
            fill={
              slug === "tomate-y-pure"
                ? CLAY
                : slug === "atun-y-pescados"
                  ? SLATE
                  : SAGE
            }
          />
          <ellipse cx="32" cy="18" rx="13" ry="3.5" fill={CREAM} />
          <rect x="23" y="27" width="18" height="10" rx="1.5" fill={CREAM} />
        </>
      );

    // 15. Limpieza del Hogar
    case "lavado-de-ropa":
      return (
        <>
          <path d="M20 18h20l4 28H18l2-28Z" fill={SLATE} />
          <path d="M40 24h5v10h-3" />
          <rect x="25" y="12" width="10" height="6" rx="1.5" fill={CREAM} />
        </>
      );
    case "lavavajillas-y-detergentes":
    case "lavandina-y-desinfectantes":
    case "pisos-y-superficies":
      return (
        <>
          <path
            d="M23 22h18l2 24H21l2-24Z"
            fill={slug === "lavandina-y-desinfectantes" ? SAND : SAGE}
          />
          <path d="M27 22v-6h14l3 4" />
        </>
      );
    case "esponjas-trapos-y-cepillos":
      return (
        <>
          <rect x="14" y="20" width="36" height="20" rx="5" fill={SAND} />
          <rect x="14" y="34" width="36" height="6" rx="2" fill={SAGE} />
        </>
      );
    case "insecticidas-y-aromatizantes":
      return (
        <>
          <rect x="24" y="20" width="16" height="26" rx="3" fill={SLATE} />
          <rect x="28" y="13" width="8" height="7" rx="1.5" fill={CREAM} />
          <path d="M44 14l4-2M44 18h5" />
        </>
      );

    // 16. Salud e Higiene
    case "cabello":
      return (
        <>
          <rect x="22" y="18" width="20" height="28" rx="5" fill={SLATE} />
          <rect x="27" y="12" width="10" height="6" rx="1.5" fill={CREAM} />
          <path d="M27 29c3-3 7-3 10 0" />
        </>
      );
    case "higiene-corporal-y-jabones":
      return (
        <>
          <rect x="15" y="24" width="34" height="18" rx="8" fill={CREAM} />
          <circle cx="44" cy="17" r="4" fill={SLATE} />
          <circle cx="50" cy="23" r="2.5" fill={SLATE} />
        </>
      );
    case "desodorantes":
      return (
        <>
          <rect x="24" y="19" width="16" height="27" rx="4" fill={SAGE} />
          <path d="M26 19a6 6 0 0 1 12 0" fill={CREAM} />
        </>
      );
    case "cuidado-bucal":
      return (
        <>
          <path d="M14 36l26-18 6 6-26 18-6-6Z" fill={SLATE} />
          <rect x="38" y="14" width="10" height="6" rx="2" fill={CREAM} />
        </>
      );
    case "cuidado-facial-y-solar":
      return (
        <>
          <circle cx="32" cy="28" r="10" fill={SAND} />
          <path d="M32 12v4M32 40v4M16 28h4M44 28h4M21 17l3 3M40 36l3 3M43 17l-3 3M24 36l-3 3" />
        </>
      );
    case "higiene-intima":
      return (
        <>
          <rect x="18" y="17" width="28" height="26" rx="6" fill={CREAM} />
          <path d="M26 30h12M32 24v12" stroke={CLAY} strokeWidth="2" />
        </>
      );
    case "afeitado-y-depilacion":
      return (
        <>
          <rect x="20" y="14" width="24" height="9" rx="3" fill={SLATE} />
          <rect x="29" y="23" width="6" height="23" rx="3" fill={CREAM} />
        </>
      );
    case "panales":
      return (
        <>
          <path d="M16 19h32v11c0 9-7 15-16 15s-16-6-16-15V19Z" fill={CREAM} />
          <path d="M16 25h8M40 25h8" stroke={SLATE} strokeWidth="2.4" />
        </>
      );
    case "alimentacion-y-formulas":
      return (
        <>
          <rect x="24" y="20" width="16" height="26" rx="4" fill={CREAM} />
          <path d="M27 20l2-8h6l2 8" fill={SAND} />
          <path d="M24 30h8M24 36h8" />
        </>
      );
    case "higiene-y-cuidado-bebe":
      return (
        <>
          <rect x="18" y="20" width="28" height="24" rx="5" fill={SLATE} />
          <path d="M26 20c0-5 12-5 12 0" fill={CREAM} />
          <circle cx="32" cy="32" r="4" fill={CREAM} />
        </>
      );
    case "suplementos-y-fitness":
      return (
        <>
          <rect x="19" y="19" width="26" height="27" rx="4" fill={SAGE} />
          <rect x="23" y="13" width="18" height="6" rx="2" fill={CREAM} />
          <path d="M27 32h10M32 27v10" />
        </>
      );

    // 17. Mascotas
    case "alimento-perro":
    case "alimento-gato":
      return (
        <>
          <path d="M19 16h26l2 30H17l2-30Z" fill={slug === "alimento-perro" ? SAND : SLATE} />
          <circle cx="32" cy="32" r="5" fill={CREAM} />
          <circle cx="26" cy="26" r="2" fill={CREAM} />
          <circle cx="38" cy="26" r="2" fill={CREAM} />
        </>
      );
    case "snacks-y-premios":
      return (
        <>
          <path d="M19 25a4 4 0 1 1 2 7h22a4 4 0 1 1 2-7 4 4 0 1 1-2 7H21a4 4 0 1 1-2-7Z" fill={SAND} />
        </>
      );
    case "accesorios-mascotas":
      return (
        <>
          <path d="M14 33h36l-4 11H18l-4-11Z" fill={SLATE} />
          <circle cx="32" cy="22" r="7" fill={CLAY} />
        </>
      );

    // 18. Bazar y Hogar
    case "cocina-y-utensilios":
      return (
        <>
          <rect x="16" y="24" width="28" height="19" rx="3" fill={SLATE} />
          <path d="M12 24h36M26 20h12" />
        </>
      );
    case "organizacion-y-hogar":
      return (
        <>
          <rect x="15" y="20" width="34" height="24" rx="3" fill={SAND} />
          <path d="M26 28h12" strokeWidth="2.2" />
        </>
      );
    case "juguetes-y-tiempo-libre":
      return (
        <>
          <circle cx="32" cy="29" r="14" fill={SAND} />
          <path d="M22 20c5 4 5 14 0 18M42 20c-5 4-5 14 0 18" />
        </>
      );
    case "automotor-y-ferreteria":
      return (
        <>
          <path d="M20 42l18-18a7 7 0 1 1 6 6L26 48l-6-6Z" fill={SLATE} />
        </>
      );
    case "jardin-y-fertilizantes":
      return (
        <>
          <path d="M20 30h24l-3 15H23l-3-15Z" fill={CLAY} />
          <path d="M32 30V18M32 24c-7 0-10-4-10-8 6 0 10 3 10 8ZM32 22c7 0 10-4 10-8-6 0-10 3-10 8Z" fill={SAGE} />
        </>
      );

    // 19. Papeles y Descartables
    case "rollos-de-cocina-y-servilletas":
    case "papel-higienico":
      return (
        <>
          <rect x="19" y="17" width="22" height="28" rx="4" fill={CREAM} />
          <ellipse cx="30" cy="17" rx="11" ry="3.5" fill={SLATE} />
          <path d="M41 26h7v16h-7" fill={CREAM} />
        </>
      );
    case "bolsas":
      return (
        <>
          <path d="M18 22h28l-2 24H20l-2-24Z" fill={SLATE} />
          <path d="M25 22v-5a7 7 0 0 1 14 0v5" />
        </>
      );
    case "papel-aluminio-y-film":
      return (
        <>
          <rect x="13" y="22" width="38" height="16" rx="4" fill={CREAM} />
          <path d="M18 28h28M18 33h22" />
        </>
      );

    default:
      return null;
  }
}

export function SubcategoryIcon({
  slug,
  fallbackSectorIconPath,
}: SubcategoryIconProps) {
  const art = renderSubcategoryArt(slug);
  if (!art && fallbackSectorIconPath) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={fallbackSectorIconPath}
        alt=""
        width={64}
        height={52}
        className="subcategory-card-img"
        loading="lazy"
      />
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 54"
      width={60}
      height={50}
      fill="none"
      aria-hidden="true"
      className="subcategory-card-svg"
    >
      <ellipse cx="32" cy="49" rx="22" ry="2.6" fill="#e2e8f0" opacity="0.65" />
      <g
        stroke={STROKE}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {art}
      </g>
    </svg>
  );
}
