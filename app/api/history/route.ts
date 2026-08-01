import { NextResponse } from "next/server";
import { formatEther } from "viem";
import { getSeries } from "@/lib/store";

export const revalidate = 0;

/** Price/FDV history for a token: /api/history?token=0x..&days=7 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token");
  if (!token) return NextResponse.json({ points: [] });

  const days = Math.min(Math.max(Number(searchParams.get("days") ?? "7"), 1), 30);
  const since = Math.floor(Date.now() / 1000) - days * 86_400;

  try {
    const series = await getSeries(token, since);
    const points = series.map((s) => ({ t: s.t, v: Number(formatEther(BigInt(s.v))) }));
    return NextResponse.json({ points });
  } catch {
    return NextResponse.json({ points: [] });
  }
}
