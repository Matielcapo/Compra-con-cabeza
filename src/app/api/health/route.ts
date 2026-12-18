import { NextResponse } from "next/server";

import { checkPostgresAndPostGis } from "@/modules/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const health = await checkPostgresAndPostGis();

    return NextResponse.json(
      {
        status: "ok",
        database: {
          connected: true,
          serverTime: health.serverTime,
          postgresVersion: health.postgresVersion,
        },
        postgis: {
          available: true,
          version: health.postgisVersion,
        },
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error desconocido al verificar PostgreSQL/PostGIS.";

    return NextResponse.json(
      {
        status: "error",
        database: {
          connected: false,
        },
        postgis: {
          available: false,
        },
        error: message,
      },
      { status: 503 }
    );
  }
}
