import type { Metadata } from "next";
import type { ReactNode } from "react";

import { SiteFooter } from "@/components/SiteFooter";

import "./globals.css";

const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  "https://comparador-precios-ar-seven.vercel.app"
).replace(/\/+$/, "");

const SITE_TITLE =
  "Comparador de Precios AR — Supermercados y Tiendas Online";
const SITE_DESCRIPTION =
  "Compará precios reales de supermercados y tiendas online de Argentina, armá tu lista de compras y descubrí dónde te conviene comprar hoy.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: "%s | Comparador de Precios AR",
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "es_AR",
    url: "/",
    siteName: "Comparador de Precios AR",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es-AR">
      <body>
        <a href="#contenido-principal" className="skip-link">
          Ir al contenido principal
        </a>
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
