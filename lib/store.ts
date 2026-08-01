/**
 * Snapshot store for the indexer. Persists per-token price/FDV snapshots so we can
 * compute 24h change and serve price history.
 *
 * Backed by Vercel KV / Upstash Redis over the REST API (fetch-based, no SDK dependency).
 * Falls back to a non-persistent in-memory map when the KV env vars are absent, so the app
 * still builds/runs locally — persistence + 24h change light up once KV is configured.
 *
 * Provision on Vercel: add a KV (Upstash) store, which sets KV_REST_API_URL +
 * KV_REST_API_TOKEN. (UPSTASH_REDIS_REST_* are also accepted.)
 */

export type Snapshot = { t: number; v: string }; // t = unix seconds, v = FDV (paired wei) as string

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const TOKEN_ = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

export function storeConfigured(): boolean {
  return Boolean(URL_ && TOKEN_);
}

const RETENTION_SECONDS = 7 * 24 * 60 * 60;

function key(token: string): string {
  return `pour:snap:${token.toLowerCase()}`;
}

// --- Upstash/Vercel KV REST helpers ---------------------------------------

async function redis(command: (string | number)[]): Promise<unknown> {
  const res = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN_}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`KV error ${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result;
}

// --- In-memory fallback (non-persistent) ----------------------------------

const mem = new Map<string, Snapshot[]>();

// --- Public API -----------------------------------------------------------

export async function pushSnapshot(token: string, snap: Snapshot): Promise<void> {
  if (!storeConfigured()) {
    const arr = mem.get(key(token)) ?? [];
    arr.push(snap);
    mem.set(
      key(token),
      arr.filter((s) => s.t >= snap.t - RETENTION_SECONDS)
    );
    return;
  }
  const member = JSON.stringify(snap);
  await redis(["ZADD", key(token), snap.t, member]);
  await redis(["ZREMRANGEBYSCORE", key(token), "-inf", String(snap.t - RETENTION_SECONDS)]);
}

/** All snapshots for a token at or after `sinceTs`, oldest first. */
export async function getSeries(token: string, sinceTs: number): Promise<Snapshot[]> {
  if (!storeConfigured()) {
    return (mem.get(key(token)) ?? []).filter((s) => s.t >= sinceTs).sort((a, b) => a.t - b.t);
  }
  const raw = (await redis([
    "ZRANGE",
    key(token),
    String(sinceTs),
    "+inf",
    "BYSCORE",
  ])) as string[];
  return (raw ?? [])
    .map((m) => {
      try {
        return JSON.parse(m) as Snapshot;
      } catch {
        return null;
      }
    })
    .filter((s): s is Snapshot => s !== null)
    .sort((a, b) => a.t - b.t);
}

export async function getLatest(token: string): Promise<Snapshot | null> {
  const series = await getSeries(token, 0);
  return series.length ? series[series.length - 1] : null;
}
