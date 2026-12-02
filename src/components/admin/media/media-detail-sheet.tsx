"use client";

import { useEffect, useState, useTransition } from "react";
import { X, Trash2, Archive } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { renameMedia, getMediaReferences, archiveMedia, deleteMedia } from "@/lib/actions/media";
import { cloudinaryImageUrl, cloudinaryVideoUrl } from "@/lib/cloudinary/url";
import type { Media } from "@/types/database";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function MediaDetailSheet({
  media,
  onClose,
  onChanged,
}: {
  media: Media;
  onClose: () => void;
  onChanged: () => void;
}) {
  const hasDatabaseRecord = UUID_REGEX.test(media.id);
  const [title, setTitle] = useState(media.title);
  const [altText, setAltText] = useState(media.alt_text ?? "");
  const [tagsInput, setTagsInput] = useState(media.tags.join(", "));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [references, setReferences] = useState<{ type: string; label: string }[] | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const save = () => {
    if (!hasDatabaseRecord) return;
    startTransition(async () => {
      try {
        await renameMedia({
          id: media.id,
          title,
          altText: altText || undefined,
          tags: tagsInput.split(",").map((t) => t.trim()).filter(Boolean),
        });
        toast.success("Saved.");
        onChanged();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not save.");
      }
    });
  };

  const startDeleteFlow = () => {
    startTransition(async () => {
      const refs = await getMediaReferences(media.id);
      setReferences(refs);
      setConfirmingDelete(true);
    });
  };

  const confirmDelete = () => {
    startTransition(async () => {
      try {
        await deleteMedia(media.id);
        toast.success("Media deleted.");
        onChanged();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not delete.");
      }
    });
  };

  const archive = () => {
    if (!hasDatabaseRecord) return;
    startTransition(async () => {
      try {
        await archiveMedia(media.id);
        toast.success("Photo archived.");
        onChanged();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not archive.");
      }
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Media details for ${media.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-sm border border-border bg-surface p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <p className="text-sm text-stone-dim">Edit media</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media details"
            className="text-stone hover:text-ivory p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
          >
            <X size={18} />
          </button>
        </div>

        <div className="rounded-sm overflow-hidden bg-ink mb-5 max-h-72 flex items-center justify-center">
          {media.kind === "video" ? (
            <video
              src={cloudinaryVideoUrl(media.secure_url || media.cloudinary_public_id)}
              controls
              className="max-h-72 w-full object-contain"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cloudinaryImageUrl(media.secure_url || media.cloudinary_public_id || media.public_id || "", { width: 800 })}
              alt={media.alt_text ?? media.title}
              className="max-h-72 w-full object-contain"
            />
          )}
        </div>

        {/* Technical Metadata Row */}
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded bg-ink/50 border border-border text-xs text-stone-dim mb-4">
          {Boolean(media.bytes) && (
            <div>
              <span className="text-stone">Size:</span>{" "}
              <span className="text-cyan-glow font-mono font-medium">
                {((media.bytes ?? 0) / (1024 * 1024)).toFixed(2)} MB
              </span>
            </div>
          )}
          {Boolean(media.width && media.height) && (
            <div>
              <span className="text-stone">Dimensions:</span>{" "}
              <span className="text-ivory font-mono">
                {media.width} &times; {media.height} px
              </span>
            </div>
          )}
          {media.format && (
            <div>
              <span className="text-stone">Format:</span>{" "}
              <span className="uppercase text-ivory font-mono">{media.format}</span>
            </div>
          )}
          <div>
            <span className="text-stone">Folder:</span>{" "}
            <span className="capitalize text-ivory">{media.folder}</span>
          </div>
        </div>

        {!hasDatabaseRecord && (
          <div className="mb-4 rounded-sm border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Loaded directly from Cloudinary while Supabase is offline. Permanent deletion is available; renaming and archiving require Supabase connectivity.
          </div>
        )}

        {!confirmingDelete ? (
          <div className="flex flex-col gap-4">
            <Input
              label="Name"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={!hasDatabaseRecord}
            />
            <Input
              label="Alt text (for accessibility & SEO)"
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              placeholder="A short description of the photo"
              disabled={!hasDatabaseRecord}
            />
            <Input
              label="Tags (comma separated)"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="wedding, night, kathmandu"
              disabled={!hasDatabaseRecord}
            />

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={archive}
                  disabled={isPending || !hasDatabaseRecord}
                >
                  <Archive size={14} /> Archive
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={startDeleteFlow}
                  disabled={isPending}
                >
                  <Trash2 size={14} /> Delete
                </Button>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={save}
                disabled={isPending || !title.trim() || !hasDatabaseRecord}
              >
                Save changes
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {references && references.length > 0 ? (
              <>
                <p className="text-sm text-ivory">
                  This photo is used in {references.length} place{references.length > 1 ? "s" : ""}. Deleting it
                  would break those:
                </p>
                <ul className="text-sm text-stone list-disc list-inside max-h-40 overflow-y-auto">
                  {references.map((ref, i) => (
                    <li key={i}>
                      {ref.type}: {ref.label}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-stone-dim">
                  Remove it from those first, or archive it instead — archived photos stay safely out of the
                  Media Library without breaking anything that already uses them.
                </p>
                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmingDelete(false)}>
                    Cancel
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={archive} disabled={isPending}>
                    Archive instead
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-ivory">
                  Delete &ldquo;{media.title}&rdquo; permanently? This removes it from Cloudinary too and can&apos;t be undone.
                </p>
                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmingDelete(false)}>
                    Cancel
                  </Button>
                  <Button type="button" variant="danger" size="sm" onClick={confirmDelete} disabled={isPending}>
                    Delete permanently
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
