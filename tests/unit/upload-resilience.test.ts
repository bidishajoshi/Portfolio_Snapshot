import test from "node:test";
import assert from "node:assert/strict";
import { createTimedFetch, isSupabaseNetworkError } from "../../src/lib/supabase/fetch.ts";
import {
  confirmUploadSchema,
  extractErrorMessage,
  inferMediaKind,
  isAllowedMediaFile,
  titleFromFilename,
} from "../../src/lib/validation/media.ts";

test("isSupabaseNetworkError identifies DNS, timeout, abort, and PostgREST network errors", () => {
  const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  assert.equal(isSupabaseNetworkError(timeoutErr), true);

  const dnsCause = Object.assign(new Error("getaddrinfo ENOTFOUND example.supabase.co"), {
    code: "ENOTFOUND",
  });
  const fetchFailed = Object.assign(new TypeError("fetch failed"), { cause: dnsCause });
  assert.equal(isSupabaseNetworkError(fetchFailed), true);

  // Supabase PostgREST error shape (plain object, not Error instance)
  assert.equal(
    isSupabaseNetworkError({
      message: "TypeError: fetch failed",
      details: "Error: getaddrinfo ENOTFOUND eyrwzaapdhjljaxnuzek.supabase.co",
    }),
    true
  );

  // PostgREST AbortError when bounded timeout cancels retryable fetch
  assert.equal(
    isSupabaseNetworkError({
      message: "AbortError: This operation was aborted",
      details: "AbortError: This operation was aborted",
    }),
    true
  );

  // Application-level SQL errors must not be classified as offline network errors
  assert.equal(
    isSupabaseNetworkError({
      message: "duplicate key value violates unique constraint",
      code: "23505",
    }),
    false
  );
  assert.equal(isSupabaseNetworkError(null), false);
});

test("createTimedFetch aborts stalled upstream requests cleanly", async () => {
  const stalledFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal?.reason || new Error("Aborted"));
      });
    });

  const timedFetch = createTimedFetch(40, stalledFetch);
  await assert.rejects(() => timedFetch("https://example.supabase.co/rest/v1/media"));
});

test("createTimedFetch respects caller-initiated abort signal", async () => {
  const slowFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new Error("Caller aborted"));
      });
    });

  const timedFetch = createTimedFetch(5000, slowFetch);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 15);

  await assert.rejects(() =>
    timedFetch("https://example.supabase.co/rest/v1/media", { signal: controller.signal })
  );
});

test("inferMediaKind handles video MIME types and extension fallbacks when MIME is empty", () => {
  assert.equal(inferMediaKind("wedding-highlight.mp4", "video/mp4"), "video");
  assert.equal(inferMediaKind("drone-shot.MOV", ""), "video");
  assert.equal(inferMediaKind("reel.webm", "application/octet-stream"), "video");
  assert.equal(inferMediaKind("portrait.heic", ""), "image");
  assert.equal(inferMediaKind("DSC_0042.JPG", "image/jpeg"), "image");
});

test("isAllowedMediaFile accepts gif and bmp in addition to RAW-adjacent camera exports", () => {
  assert.equal(isAllowedMediaFile("animated-preview.gif", ""), true);
  assert.equal(isAllowedMediaFile("studio-proof.bmp", ""), true);
  assert.equal(isAllowedMediaFile("clip.WEBM", ""), true);
  assert.equal(isAllowedMediaFile("virus.bat", "application/x-msdownload"), false);
});

test("extractErrorMessage decodes JSON messages and strips raw HTML gateway pages", () => {
  assert.equal(
    extractErrorMessage(JSON.stringify({ details: "Cloudinary key invalid" }), "Fallback"),
    "Cloudinary key invalid"
  );
  assert.equal(
    extractErrorMessage("<!DOCTYPE html><html><body>504 Gateway Time-out</body></html>", "Save failed", 504),
    "Save failed (HTTP 504)"
  );
  assert.equal(extractErrorMessage("", "Upload error", 500), "Upload error (HTTP 500)");
  assert.equal(titleFromFilename("DSC_8293-edit.final.jpg"), "DSC 8293 edit.final");
});

test("confirmUploadSchema accepts direct Cloudinary video upload payloads", () => {
  const result = confirmUploadSchema.safeParse({
    storageType: "cloudinary",
    cloudinaryPublicId: "dr-dslr/film/highlight-reel",
    publicId: "dr-dslr/film/highlight-reel",
    secureUrl: "https://res.cloudinary.com/ohapodix/video/upload/v1/dr-dslr/film/highlight-reel.mov",
    resourceType: "video",
    format: "mov",
    bytes: 18450000,
    duration: 42.5,
    kind: "video",
    folder: "film",
    title: "Kathmandu Highlight Reel",
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.kind, "video");
    assert.equal(result.data.duration, 42.5);
    assert.equal(result.data.folder, "film");
  }
});
