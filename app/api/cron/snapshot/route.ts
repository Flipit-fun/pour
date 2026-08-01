import { NextResponse } from "next/server";
import { loadLaunches } from "@/lib/indexer";
import { pushSnapshot, storeConfigured } from "@/lib/store";

export const revalidate = 0;
export const maxDuration = 60;

/**
 * Snapshots every launched coin's FDV to the store. Intended to be called by Vercel Cron
 * (see vercel.json). Guarded by CRON_SECRET — Vercel Cron sends `Authorization: Bearer <secret>`.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (request.headers.get("authorization") !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }

  // On serverless (prod) without KV, in-memory is pointless (per-invocation) — skip. In local
  // dev the process is long-lived, so the in-memory fallback works for testing.
  if (!storeConfigured() && process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, reason: "KV store not configured" }, { status: 200 });
  }

  try {
    const launches = await loadLaunches();
    const t = Math.floor(Date.now() / 1000);
    let snapshotted = 0;
    for (const l of launches) {
      if (l.fdvWei > 0n) {
        await pushSnapshot(l.token, { t, v: l.fdvWei.toString() });
        snapshotted++;
      }
    }
    return NextResponse.json({ ok: true, snapshotted, at: t });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "snapshot failed" },
      { status: 500 }
    );
  }
}
