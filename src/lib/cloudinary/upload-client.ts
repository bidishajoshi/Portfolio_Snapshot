import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_MB,
  isAllowedMediaFile,
  inferMediaKind,
} from "@/lib/validation/media";
import type { MediaFolder, Media } from "@/types/database";

export interface UploadResult {
  media: Media;
  warning?: string;
}

export interface ProgressDetail {
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  loadedMb: string;
  totalMb: string;
  formatted: string;
}

export type ProgressCallback = (progress: number | ProgressDetail) => void;

interface CloudinarySignResponse {
  storageType: "cloudinary";
  signature: string;
  timestamp: number;
  folder: string;
  apiKey: string;
  cloudName: string;
}

interface SupabaseSignResponse {
  storageType: "supabase";
  signedUrl: string;
  path: string;
  token: string;
  bucket: string;
  publicUrl: string;
}

type SignResponse = CloudinarySignResponse | SupabaseSignResponse;

interface CloudinaryUploadResponse {
  public_id?: string;
  secure_url?: string;
  resource_type?: "image" | "video";
  format?: string;
  bytes?: number;
  width?: number;
  height?: number;
  duration?: number;
  version?: number | string;
  error?: {
    message?: string;
  };
  message?: string;
}

const BITMAP_PROBE_MAX_BYTES = 20 * 1024 * 1024; // Avoid decoding >20 MB images in browser RAM

export function extractErrorMessage(raw: string, fallback: string, status?: number): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return status ? `${fallback} (HTTP ${status})` : fallback;
  }

  try {
    const parsed = JSON.parse(trimmed) as { details?: string; error?: string; message?: string };
    const candidate = parsed.details || parsed.error || parsed.message;
    if (candidate && candidate.trim()) return candidate.trim();
  } catch {
    // Non-JSON payload
  }

  if (trimmed.startsWith("<!") || trimmed.startsWith("<html")) {
    return status ? `${fallback} (HTTP ${status})` : fallback;
  }

  return trimmed.slice(0, 200);
}

/**
 * Uploads a single file directly from the browser to Cloudinary (or Supabase Storage fallback).
 * File bytes stream directly from client to storage without passing through the Next.js server.
 * Supports up to 50 MB per individual file.
 */
export async function uploadFileToCloudinary(
  file: File,
  opts: {
    folder: MediaFolder;
    title: string;
    altText?: string;
    tags?: string[];
    onProgress?: ProgressCallback;
  }
): Promise<UploadResult> {
  // Step 0: Client-side validation before any network request
  if (file.size > MAX_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `File exceeds maximum size of ${MAX_FILE_SIZE_MB} MB (selected file is ${sizeMb} MB).`
    );
  }

  if (!isAllowedMediaFile(file.name, file.type)) {
    throw new Error(
      "Unsupported format (allowed: JPG, PNG, WebP, HEIC, TIFF, AVIF, MP4, MOV, WebM)"
    );
  }

  const kind = inferMediaKind(file.name, file.type);

  // Measure natural dimensions client-side only for reasonably sized images;
  // Cloudinary extracts exact dimensions for high-res DSLR originals server-side.
  let naturalWidth: number | undefined;
  let naturalHeight: number | undefined;
  if (kind === "image" && file.size <= BITMAP_PROBE_MAX_BYTES && typeof window !== "undefined") {
    try {
      if ("createImageBitmap" in window) {
        const bmp = await createImageBitmap(file);
        naturalWidth = bmp.width;
        naturalHeight = bmp.height;
        bmp.close();
      }
    } catch {
      // Non-fatal if dimension extraction fails (e.g. HEIC/TIFF in some browsers)
    }
  }

  // Step 1: Request signed upload authorization from server (Cloudinary direct upload)
  let signRes: Response;
  try {
    signRes = await fetch("/api/cloudinary/sign", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        folder: opts.folder,
        filename: file.name,
        contentType: file.type || (kind === "video" ? "video/mp4" : "image/jpeg"),
        storageType: "cloudinary",
      }),
    });
  } catch (netErr) {
    console.error("FAILED TO REACH /api/cloudinary/sign:", netErr);
    throw new Error("Unable to connect to authorization server. Please check your network connection.");
  }

  if (!signRes.ok) {
    const raw = await signRes.text().catch(() => "");
    console.error("UPLOAD SIGN FAILED:", { status: signRes.status, raw: raw.slice(0, 300) });
    if (signRes.status === 401) {
      throw new Error("Your admin session has expired. Please sign in again to upload files.");
    }
    throw new Error(
      extractErrorMessage(
        raw,
        "Could not initialize upload authorization on the server.",
        signRes.status
      )
    );
  }

  const sign: SignResponse = await signRes.json();

  const emitProgress = (loaded: number, total: number) => {
    if (!opts.onProgress) return;
    const safeTotal = total > 0 ? total : file.size;
    const percent = Math.min(100, Math.round((loaded / safeTotal) * 100));
    const loadedMb = (loaded / (1024 * 1024)).toFixed(1);
    const totalMb = (safeTotal / (1024 * 1024)).toFixed(1);
    const detail: ProgressDetail = {
      percent,
      loadedBytes: loaded,
      totalBytes: safeTotal,
      loadedMb,
      totalMb,
      formatted: `${loadedMb} MB / ${totalMb} MB (${percent}%)`,
    };
    opts.onProgress(detail);
  };

  // Step 2A: Direct upload to Cloudinary (Primary)
  if (sign.storageType === "cloudinary") {
    const resourceType = kind === "video" ? "video" : "image";
    const formData = new FormData();
    formData.append("file", file);
    formData.append("api_key", sign.apiKey);
    formData.append("timestamp", String(sign.timestamp));
    formData.append("signature", sign.signature);
    formData.append("folder", sign.folder);

    const uploadResult = await new Promise<CloudinaryUploadResponse>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `https://api.cloudinary.com/v1_1/${sign.cloudName}/${resourceType}/upload`);
      xhr.timeout = 0; // Support large 50 MB uploads

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          emitProgress(e.loaded, e.total);
        }
      };

      xhr.onload = () => {
        let response: CloudinaryUploadResponse = {};
        try {
          response = JSON.parse(xhr.responseText) as CloudinaryUploadResponse;
        } catch {
          response = {};
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          emitProgress(file.size, file.size);
          resolve(response);
        } else {
          console.error("CLOUDINARY DIRECT UPLOAD REJECTED:", xhr.status, response);
          const msg =
            response.error?.message ||
            response.message ||
            `Upload failed with status HTTP ${xhr.status}.`;
          reject(new Error(msg));
        }
      };

      xhr.onerror = () => {
        console.error("CLOUDINARY NETWORK ERROR");
        reject(
          new Error("Network connection error while uploading to Cloudinary. Check your internet connection.")
        );
      };

      xhr.ontimeout = () => {
        console.error("CLOUDINARY TIMEOUT ERROR");
        reject(new Error("Cloudinary upload timed out. Please check your upload speed."));
      };

      xhr.onabort = () => {
        reject(new Error("Upload was cancelled."));
      };

      xhr.send(formData);
    });

    if (!uploadResult.public_id) {
      throw new Error("Cloudinary finished uploading, but did not return a valid asset public_id.");
    }

    // Step 3: Confirm upload and record media in Supabase
    let confirmRes: Response;
    try {
      confirmRes = await fetch("/api/cloudinary/confirm", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          storageType: "cloudinary",
          cloudinaryPublicId: uploadResult.public_id,
          publicId: uploadResult.public_id,
          secureUrl: uploadResult.secure_url,
          resourceType: uploadResult.resource_type || resourceType,
          format: uploadResult.format || file.name.split(".").pop()?.toLowerCase() || (kind === "video" ? "mp4" : "jpg"),
          bytes: uploadResult.bytes || file.size,
          width: uploadResult.width || naturalWidth,
          height: uploadResult.height || naturalHeight,
          duration: uploadResult.duration,
          kind,
          folder: opts.folder,
          title: opts.title || titleFromFilename(file.name),
          altText: opts.altText,
          tags: opts.tags,
        }),
      });
    } catch (confErr) {
      console.error("FAILED TO REACH /api/cloudinary/confirm:", confErr);
      throw new Error("Cloudinary upload completed, but connection to save metadata failed.");
    }

    if (!confirmRes.ok) {
      const raw = await confirmRes.text().catch(() => "");
      console.error("CONFIRM API FAILED:", { status: confirmRes.status, raw: raw.slice(0, 300) });
      throw new Error(
        extractErrorMessage(raw, "Failed to save photo record after upload.", confirmRes.status)
      );
    }

    const saved = (await confirmRes.json()) as { media?: Media; warning?: string };
    return {
      media: saved.media || (saved as unknown as Media),
      warning: saved.warning,
    };
  }

  // Step 2B: Supabase Storage fallback
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", sign.signedUrl);
    xhr.timeout = 0;

    const contentType = file.type || (kind === "video" ? "video/mp4" : "image/jpeg");
    xhr.setRequestHeader("Content-Type", contentType);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        emitProgress(e.loaded, e.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        emitProgress(file.size, file.size);
        resolve();
      } else {
        console.error("SUPABASE UPLOAD FAILED:", xhr.status, xhr.responseText);
        reject(new Error(`Direct storage upload failed (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => {
      console.error("SUPABASE UPLOAD NETWORK ERROR");
      reject(new Error("Network connection error during file upload. Please check your connection."));
    };

    xhr.ontimeout = () => {
      reject(new Error("Upload timed out. Please check your internet speed."));
    };

    xhr.onabort = () => {
      reject(new Error("Upload was cancelled."));
    };

    xhr.send(file);
  });

  const confirmRes = await fetch("/api/cloudinary/confirm", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      storageType: "supabase",
      storagePath: sign.path,
      secureUrl: sign.publicUrl,
      kind,
      folder: opts.folder,
      title: opts.title || titleFromFilename(file.name),
      altText: opts.altText,
      tags: opts.tags,
      bytes: file.size,
      width: naturalWidth,
      height: naturalHeight,
      format: file.name.split(".").pop()?.toLowerCase() || (kind === "video" ? "mp4" : "jpg"),
    }),
  });

  if (!confirmRes.ok) {
    const raw = await confirmRes.text().catch(() => "");
    throw new Error(
      extractErrorMessage(raw, "Failed to save photo record after upload.", confirmRes.status)
    );
  }

  const saved = (await confirmRes.json()) as { media?: Media; warning?: string };
  return {
    media: saved.media || (saved as unknown as Media),
    warning: saved.warning,
  };
}

/** Alias for direct clarity */
export const uploadFileDirect = uploadFileToCloudinary;

/**
 * Derives a clean starting title from a raw filename:
 * IMG_8293.JPG -> "IMG 8293"
 */
export function titleFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.[^/.]+$/, "");
  return withoutExt.replace(/[_-]+/g, " ").trim();
}
