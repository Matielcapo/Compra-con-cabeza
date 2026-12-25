import { ImageResponse } from "next/og";

export const alt =
  "Comparador de Precios AR — Supermercados y tiendas online de Argentina";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#f8f6f1",
          padding: "56px 64px",
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          borderTop: "14px solid #0f766e",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              width: "56px",
              height: "56px",
              borderRadius: "14px",
              backgroundColor: "#0f766e",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
              gap: "6px",
              padding: "12px 10px",
            }}
          >
            <div
              style={{
                width: "8px",
                height: "16px",
                borderRadius: "3px",
                backgroundColor: "#ccfbf1",
              }}
            />
            <div
              style={{
                width: "8px",
                height: "24px",
                borderRadius: "3px",
                backgroundColor: "#ffffff",
              }}
            />
            <div
              style={{
                width: "8px",
                height: "32px",
                borderRadius: "3px",
                backgroundColor: "#99f6e4",
              }}
            />
          </div>
          <div
            style={{
              display: "flex",
              padding: "8px 18px",
              borderRadius: "999px",
              backgroundColor: "#e6f2ef",
              color: "#0f766e",
              fontSize: "20px",
              fontWeight: 700,
              letterSpacing: "0.04em",
            }}
          >
            ARGENTINA · ACTUALIZACIÓN DIARIA
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div
            style={{
              fontSize: "66px",
              fontWeight: 800,
              color: "#0f172a",
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
            }}
          >
            Comparador de Precios AR
          </div>
          <div
            style={{
              fontSize: "30px",
              color: "#475569",
              lineHeight: 1.35,
              maxWidth: "960px",
            }}
          >
            Compará precios reales de supermercados y tiendas online, armá tu
            lista de compras y encontrá dónde te sale más barato hoy.
          </div>
        </div>

        <div style={{ display: "flex", gap: "16px", flexWrap: "wrap" }}>
          {[
            "Supermercados y tiendas online",
            "Precio comparable por kg / L",
            "1 comercio vs. compra dividida",
          ].map((label) => (
            <div
              key={label}
              style={{
                display: "flex",
                padding: "12px 22px",
                borderRadius: "999px",
                backgroundColor: "#ffffff",
                border: "2px solid #cbd5e1",
                color: "#0f172a",
                fontSize: "22px",
                fontWeight: 600,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    size
  );
}
