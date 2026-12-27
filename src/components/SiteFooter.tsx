export function SiteFooter() {
  return (
    <footer className="site-footer" role="contentinfo">
      <div className="site-footer-inner">
        <div className="site-footer-grid">
          <div className="site-footer-col">
            <strong className="site-footer-brand">
              Comparador de Precios AR
            </strong>
            <p className="site-footer-text">
              Herramienta independiente para comparar precios reales de
              supermercados y tiendas online de Argentina, armar tu lista y
              encontrar dónde conviene comprar.
            </p>
          </div>

          <div className="site-footer-col">
            <strong className="site-footer-heading">
              Actualización y transparencia
            </strong>
            <p className="site-footer-text">
              Los precios y el stock se actualizan de forma automática todos los
              días desde los catálogos públicos de cada tienda. Los precios
              finales, promociones bancarias y costos de envío se confirman
              siempre en el sitio del comercio de destino.
            </p>
          </div>

          <div className="site-footer-col">
            <strong className="site-footer-heading">Enlaces útiles</strong>
            <ul className="site-footer-links">
              <li>
                <a href="#contenido-principal">Volver al catálogo</a>
              </li>
              <li>
                <a
                  href="https://github.com/Matielcapo/Compra-con-cabeza/issues"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Reportar un precio o sugerir tienda ↗
                </a>
              </li>
            </ul>
            <details className="site-footer-details">
              <summary>Metodología de comparación</summary>
              <p className="site-footer-text" style={{ marginTop: "0.35rem" }}>
                Agrupamos productos idénticos por código de barras y presentación
                normalizada (g, kg, ml, L), calculamos el precio comparable por
                unidad y filtramos anomalías evidentes sin alterar los montos
                publicados por cada comercio.
              </p>
            </details>
          </div>
        </div>

        <div className="site-footer-bottom">
          <span>
            Precios de referencia en pesos argentinos (ARS) · Sin costo de envío
            incluido.
          </span>
          <span>
            24 comercios online de Argentina · Actualización diaria automática
          </span>
        </div>
      </div>
    </footer>
  );
}
