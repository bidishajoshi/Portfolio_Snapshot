import "server-only";
import { v2 as cloudinary } from "cloudinary";

let configured = false;

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/**
 * Reads and trims Cloudinary server credentials from environment variables so
 * stray whitespace or trailing newlines in deployment secrets never corrupt signatures.
 */
export function getCloudinaryCredentials(): CloudinaryCredentials | null {
  const cloudName = (
    process.env.CLOUDINARY_CLOUD_NAME ||
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ||
    ""
  ).trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();

  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }

  return { cloudName, apiKey, apiSecret };
}

/**
 * Configures and returns the server-side Cloudinary SDK instance.
 * CLOUDINARY_API_SECRET never leaves the server — this file is imported
 * only by Route Handlers and Server Actions (see the `server-only` guard).
 */
export function getCloudinary() {
  const creds = getCloudinaryCredentials();
  if (!creds) {
    throw new Error(
      "Missing Cloudinary credentials. Set CLOUDINARY_CLOUD_NAME, " +
        "CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET."
    );
  }

  if (!configured) {
    cloudinary.config({
      cloud_name: creds.cloudName,
      api_key: creds.apiKey,
      api_secret: creds.apiSecret,
      secure: true,
    });
    configured = true;
  }

  return cloudinary;
}

/** Folder layout inside Cloudinary, mirrored by the `media_folder` enum. */
export function cloudinaryFolderFor(folder: string) {
  return `dr-dslr/${folder}`;
}
