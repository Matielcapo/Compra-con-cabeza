export function SiteFooter() {
  return (
    <footer className="site-footer" role="contentinfo">
      <div className="site-footer-inner">
        <div className="site-footer-bar">
          <div className="site-footer-info">
            <strong className="site-footer-brand">Comprá con Cabeza</strong>
            <p className="site-footer-text">
              Precios de referencia de catálogos públicos de Argentina. Los
              montos finales, promociones y envíos se confirman siempre en cada
              comercio.
            </p>
          </div>

          <a
            className="site-footer-action"
            href="https://github.com/Matielcapo/Compra-con-cabeza/issues"
            target="_blank"
            rel="noopener noreferrer"
          >
            Reportar un precio o sugerir tienda ↗
          </a>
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
