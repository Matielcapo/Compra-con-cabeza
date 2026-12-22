"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCart } from "./CartProvider";

export function FloatingCartBar() {
  const pathname = usePathname();
  const { hydrated, totalItems, totalUnits } = useCart();

  // Evitar superposición y duplicación con el panel "Mi lista" y su botón en el home/catálogo
  if (!hydrated || totalItems === 0 || pathname === "/" || pathname === "/changuito") {
    return null;
  }

  return (
    <aside
      className="floating-cart-bar"
      aria-label="Resumen del changuito comparador"
    >
      <div className="floating-cart-inner">
        <div className="floating-cart-summary">
          <strong>
            Changuito: {totalItems}{" "}
            {totalItems === 1 ? "producto" : "productos"}
          </strong>
          {totalUnits > totalItems && (
            <span className="muted-note"> ({totalUnits} u.)</span>
          )}
        </div>
        <Link href="/changuito" className="btn btn-primary btn-sm floating-cart-cta">
          Comparar changuito →
        </Link>
      </div>
    </aside>
  );
}
