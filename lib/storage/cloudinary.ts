import "server-only";
import { createHash } from "node:crypto";

/**
 * Cloudinary storage helper (server-only).
 * Zero extra dependencies — uses Node `crypto` + native `fetch`.
 *
 * Required env vars:
 *  - CLOUDINARY_CLOUD_NAME
 *  - CLOUDINARY_API_KEY
 *  - CLOUDINARY_API_SECRET
 */

export type CloudinaryResourceType = "image" | "video" | "raw" | "auto";

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function getCloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() || "";
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim() || "";
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() || "";
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

export function isCloudinaryConfigured(): boolean {
  return getCloudinaryConfig() !== null;
}

/**
 * Generates a Cloudinary SHA-1 signature for signed uploads/deletes.
 * Keeps `CLOUDINARY_API_SECRET` strictly on the server.
 */
export function signCloudinaryParams(
  params: Record<string, string | number | boolean | undefined>,
  apiSecret: string,
): string {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");

  return createHash("sha1")
    .update(toSign + apiSecret)
    .digest("hex");
}

/**
 * Creates a signed direct-upload ticket so the browser can upload
 * directly to Cloudinary without passing large files through Vercel.
 */
export function createCloudinaryUploadTicket(input: {
  folder?: string;
  resourceType?: CloudinaryResourceType;
  publicId?: string;
}): {
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder?: string;
  publicId?: string;
} {
  const cfg = getCloudinaryConfig();
  if (!cfg) {
    throw new Error("CLOUDINARY_NOT_CONFIGURED");
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const resourceType = input.resourceType ?? "auto";
  const signParams: Record<string, string | number | undefined> = {
    timestamp,
    folder: input.folder,
    public_id: input.publicId,
  };

  const signature = signCloudinaryParams(signParams, cfg.apiSecret);

  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/${resourceType}/upload`,
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    timestamp,
    signature,
    folder: input.folder,
    publicId: input.publicId,
  };
}

/**
 * Deletes an asset from Cloudinary (server-only).
 */
export async function deleteCloudinaryAsset(input: {
  publicId: string;
  resourceType?: Exclude<CloudinaryResourceType, "auto">;
}): Promise<{ ok: boolean; result?: string; error?: string }> {
  const cfg = getCloudinaryConfig();
  if (!cfg) return { ok: false, error: "CLOUDINARY_NOT_CONFIGURED" };

  const timestamp = Math.floor(Date.now() / 1000);
  const resourceType = input.resourceType ?? "video"; // audio files are stored under resource_type=video in Cloudinary
  const signature = signCloudinaryParams(
    { public_id: input.publicId, timestamp },
    cfg.apiSecret,
  );

  const form = new FormData();
  form.set("public_id", input.publicId);
  form.set("api_key", cfg.apiKey);
  form.set("timestamp", String(timestamp));
  form.set("signature", signature);

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${cfg.cloudName}/${resourceType}/destroy`,
    { method: "POST", body: form },
  );

  if (!res.ok) {
    return { ok: false, error: `HTTP ${res.status}` };
  }
  const data = (await res.json()) as { result?: string };
  return { ok: data.result === "ok", result: data.result };
}
