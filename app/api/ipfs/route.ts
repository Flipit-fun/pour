import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

/**
 * Pins launch assets to IPFS via Pinata. Falls back to a deterministic stub URI
 * when no Pinata credentials are configured (so the flow still works locally).
 *
 * Auth: PINATA_JWT (preferred) or PINATA_API_KEY + PINATA_API_SECRET.
 *
 * POST body (JSON):
 *   { kind: "json", json: object }
 *   { kind: "file", base64: string, contentType: string, filename?: string }
 */

const JWT = process.env.PINATA_JWT;
const API_KEY = process.env.PINATA_API_KEY;
const API_SECRET = process.env.PINATA_API_SECRET;

function pinataConfigured() {
  return Boolean(JWT || (API_KEY && API_SECRET));
}

function pinataHeaders(): Record<string, string> {
  if (JWT) return { Authorization: `Bearer ${JWT}` };
  return { pinata_api_key: API_KEY!, pinata_secret_api_key: API_SECRET! };
}

function stubUri(content: string): string {
  const digest = createHash("sha256").update(content).digest("hex").slice(0, 46);
  return `ipfs://bafyStub${digest}`;
}

async function pinJson(json: unknown): Promise<string> {
  if (!pinataConfigured()) return stubUri(JSON.stringify(json));
  const res = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...pinataHeaders() },
    body: JSON.stringify({ pinataContent: json }),
  });
  if (!res.ok) throw new Error(`Pinata JSON pin failed (${res.status})`);
  const data = (await res.json()) as { IpfsHash: string };
  return `ipfs://${data.IpfsHash}`;
}

async function pinFile(base64: string, contentType: string, filename: string): Promise<string> {
  if (!pinataConfigured()) return stubUri(base64);
  const bytes = Buffer.from(base64, "base64");
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: contentType }), filename);
  const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
    method: "POST",
    headers: pinataHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(`Pinata file pin failed (${res.status})`);
  const data = (await res.json()) as { IpfsHash: string };
  return `ipfs://${data.IpfsHash}`;
}

export async function POST(request: Request) {
  let body: {
    kind?: string;
    json?: unknown;
    base64?: string;
    contentType?: string;
    filename?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  try {
    if (body.kind === "json" && body.json !== undefined) {
      const uri = await pinJson(body.json);
      return NextResponse.json({ uri, stub: !pinataConfigured() });
    }
    if (body.kind === "file" && body.base64) {
      const uri = await pinFile(body.base64, body.contentType ?? "application/octet-stream", body.filename ?? "image");
      return NextResponse.json({ uri, stub: !pinataConfigured() });
    }
    return NextResponse.json({ error: "missing or invalid kind" }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "pin failed" },
      { status: 502 }
    );
  }
}
