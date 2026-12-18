export function formatArs(
  value: string | number | null | undefined,
  currency = "ARS"
): string {
  if (value === null || value === undefined) return "No informado";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "No informado";
  const prefix = currency === "ARS" ? "$" : `${currency} `;
  return `${prefix} ${num.toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTimeAr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatRelativeAge(isoString: string, nowMs = Date.now()): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "antigüedad desconocida";
  const diffSec = Math.max(0, Math.floor((nowMs - date.getTime()) / 1000));
  if (diffSec < 60) return "hace menos de 1 min";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "hace 1 día";
  if (diffDays < 30) return `hace ${diffDays} días`;
  const diffMonths = Math.floor(diffDays / 30);
  return diffMonths === 1 ? "hace 1 mes" : `hace ${diffMonths} meses`;
}

export function formatEstablishmentLabel(
  effectiveType: string | null,
  classificationStatus: string
): string {
  if (effectiveType) {
    return effectiveType
      .replace(/^especializado_/, "Especializado: ")
      .replace(/_/g, " ")
      .replace(/^\w/, (c) => c.toUpperCase());
  }
  if (classificationStatus === "pendiente_clasificacion") {
    return "Pendiente de clasificación";
  }
  return "Sin categoría";
}

export function formatDistanceKm(meters: number | null | undefined): string | null {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return null;
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}
