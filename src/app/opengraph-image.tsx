import { ImageResponse } from "next/og";

export const alt =
  "Comprá con Cabeza — Tu lista del súper, siempre al mejor precio";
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
          position: "relative",
          backgroundColor: "#f8f4ea",
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          overflow: "hidden",
        }}
      >
        {/* Formas orgánicas decorativas suaves */}
        <div
          style={{
            position: "absolute",
            top: "-110px",
            right: "-90px",
            width: "440px",
            height: "440px",
            borderRadius: "999px",
            backgroundColor: "#e3eee4",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: "-140px",
            left: "-100px",
            width: "380px",
            height: "380px",
            borderRadius: "999px",
            backgroundColor: "#f6e5c8",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: "-70px",
            right: "310px",
            width: "240px",
            height: "240px",
            borderRadius: "999px",
            backgroundColor: "#f4ded5",
          }}
        />

        {/* Contenido principal en 2 columnas */}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "48px 56px",
            gap: "44px",
          }}
        >
          {/* Columna izquierda (~52%): Logo + Título + Subtítulo + Etiqueta cálida */}
          <div
            style={{
              width: "52%",
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              justifyContent: "center",
              gap: "20px",
            }}
          >
            {/* Logo ilustrado estilo cuento/Ghibli */}
            <svg
              width="92"
              height="92"
              viewBox="0 0 64 64"
              fill="none"
            >
              <rect
                x="2"
                y="2"
                width="60"
                height="60"
                rx="16"
                fill="#ffffff"
                stroke="#dfd5c0"
                strokeWidth="2"
              />
              <ellipse cx="32" cy="54.5" rx="18" ry="2.6" fill="#d9d2c0" />
              <path
                d="M32 6v3M21.8 10.2l2.2 2.2M42.2 10.2l-2.2 2.2"
                stroke="#d99b26"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M32 11c-4.2 0-7.4 3.1-7.4 7 0 2.4 1.2 4.4 3 5.6.6.4 1 1.1 1 1.8v.8h6.8v-.8c0-.7.4-1.4 1-1.8 1.8-1.2 3-3.2 3-5.6 0-3.9-3.2-7-7.4-7Z"
                fill="#fde68a"
                stroke="#334155"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M29.4 26.5h5.2"
                stroke="#334155"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <rect
                x="37"
                y="27.5"
                width="9"
                height="12.5"
                rx="2.5"
                fill="#f3efe4"
                stroke="#334155"
                strokeWidth="1.9"
              />
              <rect x="37" y="31.5" width="9" height="4.2" fill="#8aa88b" />
              <circle
                cx="22.2"
                cy="34.5"
                r="5.6"
                fill="#cf8575"
                stroke="#334155"
                strokeWidth="1.9"
              />
              <ellipse
                cx="31.8"
                cy="34.2"
                rx="6.2"
                ry="4.5"
                fill="#e7c38a"
                stroke="#334155"
                strokeWidth="1.9"
              />
              <path
                d="M14.5 36.5h35l-3.4 14.2c-.5 2-2.2 3.3-4.2 3.3H22.1c-2 0-3.7-1.3-4.2-3.3l-3.4-14.2Z"
                fill="#dfbe8a"
                stroke="#334155"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <rect
                x="12.5"
                y="34.5"
                width="39"
                height="4.8"
                rx="2.4"
                fill="#c99e63"
                stroke="#334155"
                strokeWidth="2"
              />
            </svg>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "14px",
              }}
            >
              <div
                style={{
                  fontSize: "62px",
                  fontWeight: 800,
                  color: "#1e293b",
                  lineHeight: 1.05,
                  letterSpacing: "-0.025em",
                }}
              >
                Comprá con Cabeza
              </div>
              <div
                style={{
                  fontSize: "28px",
                  fontWeight: 500,
                  color: "#475569",
                  lineHeight: 1.32,
                }}
              >
                Tu lista del súper, siempre al mejor precio.
              </div>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "10px 20px",
                borderRadius: "999px",
                backgroundColor: "#ffffff",
                border: "2px solid #dfd6c3",
                color: "#334155",
                fontSize: "20px",
                fontWeight: 600,
                marginTop: "6px",
              }}
            >
              <div
                style={{
                  width: "10px",
                  height: "10px",
                  borderRadius: "999px",
                  backgroundColor: "#0f766e",
                }}
              />
              <span>Gratis · Supermercados de Argentina</span>
            </div>
          </div>

          {/* Columna derecha (~48%): Tarjeta mockup visual de la app */}
          <div
            style={{
              width: "46%",
              display: "flex",
              flexDirection: "column",
              backgroundColor: "#ffffff",
              borderRadius: "24px",
              border: "2px solid #e2dac8",
              padding: "26px 28px",
              boxShadow: "0 20px 44px rgba(30, 41, 59, 0.12)",
              gap: "16px",
            }}
          >
            {/* Cabecera del mockup con mini ilustraciones */}
            <div
              style={{
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingBottom: "14px",
                borderBottom: "1px solid #ede7da",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                }}
              >
                <div
                  style={{
                    fontSize: "22px",
                    fontWeight: 800,
                    color: "#1e293b",
                  }}
                >
                  Tu lista del súper
                </div>
                <div
                  style={{
                    fontSize: "15px",
                    color: "#64748b",
                    fontWeight: 500,
                  }}
                >
                  Comparación al instante
                </div>
              </div>

              {/* 4 mini ilustraciones cálidas */}
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                {/* Leche */}
                <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                  <rect x="8" y="8" width="16" height="20" rx="3" fill="#f3efe4" stroke="#334155" strokeWidth="1.8" />
                  <rect x="8" y="14" width="16" height="6" fill="#8aa88b" />
                  <path d="M11 8l2-4h6l2 4" fill="#dfbe8a" stroke="#334155" strokeWidth="1.8" strokeLinejoin="round" />
                </svg>
                {/* Manzana */}
                <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                  <circle cx="16" cy="18" r="9" fill="#cf8575" stroke="#334155" strokeWidth="1.8" />
                  <path d="M16 9V5" stroke="#334155" strokeWidth="1.8" strokeLinecap="round" />
                  <path d="M16 8c3-3 6-3 7-1-1 2-4 3-7 1Z" fill="#8aa88b" stroke="#334155" strokeWidth="1.5" />
                </svg>
                {/* Pan */}
                <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                  <ellipse cx="16" cy="18" rx="11" ry="7.5" fill="#dfbe8a" stroke="#334155" strokeWidth="1.8" />
                  <path d="M12 14l2 4M18 14l2 4" stroke="#334155" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
                {/* Botella */}
                <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                  <rect x="10" y="11" width="12" height="17" rx="4" fill="#8aa88b" stroke="#334155" strokeWidth="1.8" />
                  <rect x="13" y="5" width="6" height="6" rx="1.5" fill="#dfbe8a" stroke="#334155" strokeWidth="1.8" />
                </svg>
              </div>
            </div>

            {/* 3 filas comparativas */}
            <div style={{ display: "flex", flexDirection: "column", gap: "11px" }}>
              {/* Ganadora */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "16px 18px",
                  borderRadius: "14px",
                  backgroundColor: "#ecfdf5",
                  border: "2px solid #10b981",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <div
                    style={{
                      fontSize: "21px",
                      fontWeight: 800,
                      color: "#065f46",
                    }}
                  >
                    Opción 1
                  </div>
                  <div
                    style={{
                      padding: "4px 12px",
                      borderRadius: "999px",
                      backgroundColor: "#0f766e",
                      color: "#ffffff",
                      fontSize: "14px",
                      fontWeight: 700,
                    }}
                  >
                    Más barato
                  </div>
                </div>
                <div
                  style={{
                    fontSize: "26px",
                    fontWeight: 800,
                    color: "#065f46",
                  }}
                >
                  $ 58.400
                </div>
              </div>

              {/* Opción 2 */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "14px 18px",
                  borderRadius: "14px",
                  backgroundColor: "#faf8f3",
                  border: "1.5px solid #e7e1d3",
                }}
              >
                <div
                  style={{
                    fontSize: "20px",
                    fontWeight: 600,
                    color: "#334155",
                  }}
                >
                  Opción 2
                </div>
                <div
                  style={{
                    fontSize: "23px",
                    fontWeight: 700,
                    color: "#475569",
                  }}
                >
                  $ 66.900
                </div>
              </div>

              {/* Opción 3 */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "14px 18px",
                  borderRadius: "14px",
                  backgroundColor: "#faf8f3",
                  border: "1.5px solid #e7e1d3",
                }}
              >
                <div
                  style={{
                    fontSize: "20px",
                    fontWeight: 600,
                    color: "#64748b",
                  }}
                >
                  Opción 3
                </div>
                <div
                  style={{
                    fontSize: "23px",
                    fontWeight: 700,
                    color: "#64748b",
                  }}
                >
                  $ 73.200
                </div>
              </div>
            </div>

            {/* Badge destacado de ahorro */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "13px 18px",
                borderRadius: "14px",
                backgroundColor: "#fef3c7",
                border: "2px solid #f59e0b",
                color: "#92400e",
                fontSize: "21px",
                fontWeight: 800,
                marginTop: "4px",
              }}
            >
              Ahorrás $ 14.800 en 1 clic
            </div>
          </div>
        </div>
      </div>
    ),
    size
  );
}
