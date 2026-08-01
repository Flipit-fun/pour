// Local "cron": pings the snapshot endpoint on an interval so the indexer records
// price history while you develop. Run alongside `npm run dev`:
//   npm run snapshot:loop
// Env: SNAPSHOT_URL (default http://localhost:3000/api/cron/snapshot),
//      SNAPSHOT_INTERVAL_SEC (default 60), CRON_SECRET (if you set one locally).
const url = process.env.SNAPSHOT_URL || "http://localhost:3000/api/cron/snapshot";
const intervalMs = Number(process.env.SNAPSHOT_INTERVAL_SEC || 60) * 1000;
const secret = process.env.CRON_SECRET;
const headers = secret ? { Authorization: `Bearer ${secret}` } : {};

async function tick() {
  try {
    const res = await fetch(url, { headers });
    console.log(new Date().toISOString(), res.status, await res.text());
  } catch (e) {
    console.error(new Date().toISOString(), e instanceof Error ? e.message : e);
  }
}

console.log(`snapshot loop -> ${url} every ${intervalMs / 1000}s`);
tick();
setInterval(tick, intervalMs);
