import type { TokenMetadata } from "@/config/launch";

async function post(body: unknown): Promise<string> {
  const res = await fetch("/api/ipfs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const msg = await res.json().catch(() => ({}));
    throw new Error((msg as { error?: string }).error ?? "IPFS pin failed");
  }
  const data = (await res.json()) as { uri: string };
  return data.uri;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(((reader.result as string) ?? "").split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("file read failed"));
    reader.readAsDataURL(file);
  });
}

/** Pins the image, then the metadata JSON referencing it. Returns the metadata URI. */
export async function pinTokenMetadata(
  meta: Omit<TokenMetadata, "image">,
  imageFile: File | null
): Promise<string> {
  let image = "";
  if (imageFile) {
    const base64 = await fileToBase64(imageFile);
    image = await post({
      kind: "file",
      base64,
      contentType: imageFile.type,
      filename: imageFile.name,
    });
  }
  const full: TokenMetadata = { ...meta, image };
  return post({ kind: "json", json: full });
}
