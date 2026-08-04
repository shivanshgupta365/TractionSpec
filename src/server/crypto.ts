import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function key() { return createHash("sha256").update(process.env.APP_ENCRYPTION_KEY ?? "local-development-key-only").digest(); }
export function seal(value: string) {
  const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}
export function unseal(value: string) {
  const payload = Buffer.from(value, "base64url"); const iv = payload.subarray(0, 12); const tag = payload.subarray(12, 28); const encrypted = payload.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key(), iv); decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
