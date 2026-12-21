import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "Comparador de Precios — CABA y AMBA",
  description:
    "Compará precios en mayoristas y comercios de CABA y AMBA, armá tu lista de compras y encontrá dónde te conviene comprar.",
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
      </body>
    </html>
  );
}
