import { createDecipheriv } from "node:crypto";

// Reverses whatsapp-service's encryptPii (AES-256-GCM, "v1:iv:tag:ciphertext",
// key = OPS_DATA_KEY, 32 bytes base64). Returns null if the key is missing or
// wrong, or the value was tampered with.
export function decryptPii(
  enc: string | null | undefined,
  keyB64: string | undefined = process.env.OPS_DATA_KEY,
): string | null {
  if (!enc || !keyB64) return null;
  const parts = enc.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const key = Buffer.from(keyB64, "base64");
  if (key.length !== 32) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(parts[1], "base64"),
    );
    decipher.setAuthTag(Buffer.from(parts[2], "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[3], "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
