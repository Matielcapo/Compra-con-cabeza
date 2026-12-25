import type { MetadataRoute } from "next";

import { CATALOG_SECTORS } from "@/modules/catalog/sectors";

const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ??
  "https://comparador-precios-ar-seven.vercel.app"
).replace(/\/+$/, "");

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    {
      url: SITE_URL,
      lastModified: now,
      changeFrequency: "daily",
      priority: 1,
    },
    ...CATALOG_SECTORS.map((sector) => ({
      url: `${SITE_URL}/?sector=${encodeURIComponent(sector.slug)}`,
      lastModified: now,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
  ];
}
