import type { Metadata } from "next";
import type { ReactNode } from "react";

import { SiteFooter } from "@/components/SiteFooter";

import "./globals.css";

const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  "https://comparador-precios-ar-seven.vercel.app"
).replace(/\/+$/, "");

const SITE_TITLE =
  "Comprá con Cabeza — Tu lista del súper al mejor precio";
const SITE_DESCRIPTION =
  "Armá tu lista del súper, compará precios reales en Argentina y descubrí al toque dónde te sale más barato.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: "%s | Comprá con Cabeza",
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "es_AR",
    url: "/",
    siteName: "Comprá con Cabeza",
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
