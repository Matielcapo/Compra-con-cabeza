import type { Metadata } from "next";
import { Suspense } from "react";

import { CartCompareView } from "@/components/CartCompareView";

export const metadata: Metadata = {
  title: "Changuito comparador — Comparador de Precios",
  description:
    "Compará el costo total de tu changuito en un solo supermercado o combinando tiendas para maximizar tu ahorro.",
};

export default function ChanguitoPage() {
  return (
    <Suspense
      fallback={
        <main id="contenido-principal" className="app-shell">
          <section className="panel cart-empty-state">
            <p className="muted-note">Cargando tu changuito...</p>
          </section>
        </main>
      }
    >
      <CartCompareView />
    </Suspense>
  );
}
