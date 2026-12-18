import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "Comparador Abierto de Precios AR — CABA / AMBA",
  description:
    "Buscador abierto multi-fuente de precios con filtros acumulativos, listas locales en IndexedDB y transparencia de origen y verificación.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es-AR">
      <body>{children}</body>
    </html>
  );
}
