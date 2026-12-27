interface BrandLogoProps {
  readonly size?: number;
  readonly className?: string;
}

/**
 * Logo artesanal de "Comprá con Cabeza" en el mismo estilo ilustrado cálido
 * (trazos redondeados #334155 y paleta salvia/miel/terracota) que las tarjetas de sectores.
 */
export function BrandLogo({ size = 44, className }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {/* Fondo redondeado cálido */}
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill="#faf4e6"
        stroke="#e2d9c5"
        strokeWidth="1.5"
      />
      {/* Sombra suave bajo la canasta */}
      <ellipse cx="32" cy="54.5" rx="18" ry="2.6" fill="#d9d2c0" opacity="0.7" />

      {/* Rayitos de idea alrededor de la lamparita */}
      <g
        stroke="#d99b26"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M32 6.5v2.8" />
        <path d="M22.2 10.5l2 2" />
        <path d="M41.8 10.5l-2 2" />
      </g>

      {/* Lamparita cálida (la "cabeza" / idea inteligente) */}
      <g
        stroke="#334155"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M32 11.2c-4.1 0-7.2 3-7.2 6.8 0 2.4 1.2 4.3 3 5.5.6.4 1 1.1 1 1.8v.8h6.4v-.8c0-.7.4-1.4 1-1.8 1.8-1.2 3-3.1 3-5.5 0-3.8-3.1-6.8-7.2-6.8Z"
          fill="#fde68a"
        />
        <path d="M29.4 26.2h5.2" />
        <path d="M30.2 28.5h3.6" />
        {/* Brillo suave interno */}
        <path d="M28.8 16.5c.4-1.5 1.5-2.5 3-2.7" stroke="#ffffff" strokeWidth="1.5" />
      </g>

      {/* Productos simpáticos asomando de la canasta */}
      <g
        stroke="#334155"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Botellita / leche salvia a la derecha */}
        <rect x="37" y="27.5" width="9" height="12.5" rx="2.5" fill="#f3efe4" />
        <rect x="37" y="31.5" width="9" height="4.2" fill="#8aa88b" />
        <rect x="39" y="24.8" width="5" height="3" rx="1" fill="#8aa88b" />

        {/* Manzanita terracota a la izquierda */}
        <circle cx="22.2" cy="34.5" r="5.6" fill="#cf8575" />
        <path d="M22.2 29v-2.2" />
        <path d="M22.4 28.4c1.8-1.8 4-1.8 4.8-.8-1 1.5-2.8 2.2-4.8.8Z" fill="#8aa88b" />

        {/* Pan / baguette cálido en el centro */}
        <ellipse cx="31.8" cy="34.2" rx="6.2" ry="4.5" fill="#e7c38a" />
        <path d="M29.2 32.5l1.6 2.2M32.6 32.2l1.6 2.2" strokeWidth="1.3" />
      </g>

      {/* Canastita clásica tejida con bordes suaves */}
      <g
        stroke="#334155"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Cuerpo de la canasta */}
        <path
          d="M14.5 36.5h35l-3.4 14.2c-.5 2-2.2 3.3-4.2 3.3H22.1c-2 0-3.7-1.3-4.2-3.3l-3.4-14.2Z"
          fill="#dfbe8a"
        />
        {/* Borde superior redondeado de la canasta */}
        <rect x="12.5" y="34.5" width="39" height="4.8" rx="2.4" fill="#c99e63" />
        {/* Trama tejida sutil */}
        <path d="M23 40.5l1.2 12M32 40.5v12M41 40.5l-1.2 12" strokeWidth="1.35" opacity="0.7" />
        <path d="M17.8 46.2h28.4" strokeWidth="1.35" opacity="0.65" />
      </g>
    </svg>
  );
}
