"use client";

import { useState } from "react";
import { AlertCircleIcon, Eye, FileText, Loader2, UploadIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FilePreviewTrigger } from "@/components/file-viewer-modal";
import { apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";
import { useFileUpload } from "@/hooks/use-file-upload";

const MAX_SIZE_MB = 5;

/** "Attach Proof": uploads the receipt straight away and reports its URL. */
export function ReceiptUploadField({ receiptUrl, onReceiptUrl }: { receiptUrl: string; onReceiptUrl: (url: string) => void }) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [
    { files, isDragging, errors: uploadErrors },
    { handleDragEnter, handleDragLeave, handleDragOver, handleDrop, openFileDialog, removeFile, getInputProps },
  ] = useFileUpload({
    accept: "image/png,image/jpeg,image/jpg,image/webp,application/pdf,.pdf",
    maxSize: MAX_SIZE_MB * 1024 * 1024,
    onFilesAdded: async (addedFiles) => {
      const file = addedFiles[0]?.file;
      if (!file || !(file instanceof File)) return;
      setUploadError(null);
      setUploading(true);
      try {
        const contentType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/png");
        const res = await apiPost<{ uploadType: "proxy"; url: string }>("/api/tenant/fleet/payments/upload", { contentType });
        if (res.error || !res.data) {
          setUploadError(res.error?.message ?? "Upload could not be started.");
          return;
        }
        const up = await uploadThroughServer(res.data.url, file);
        if (!up.ok) {
          setUploadError(up.message);
          return;
        }
        onReceiptUrl(up.publicUrl);
      } catch (err: unknown) {
        setUploadError(err instanceof Error && err.message ? err.message : "Failed to upload.");
      } finally {
        setUploading(false);
      }
    },
  });

  const first = files[0];
  const localFile = first?.file instanceof File ? first.file : null;
  const previewUrl = receiptUrl || first?.preview || null;
  const displayFileName = localFile?.name || "Payment Receipt";
  const isPdf = Boolean(
    (localFile && (localFile.type === "application/pdf" || localFile.name.toLowerCase().endsWith(".pdf"))) ||
      (previewUrl && previewUrl.toLowerCase().includes(".pdf"))
  );

  return (
    <div className="space-y-2 md:col-span-2">
      <Label>Attach Proof</Label>
      <div className="relative">
        <div
          className="relative flex min-h-48 flex-col items-center justify-center overflow-hidden rounded-xl border border-input border-dashed p-4 transition-colors has-[input:focus]:border-ring has-[input:focus]:ring-[3px] has-[input:focus]:ring-ring/50 data-[dragging=true]:bg-accent/50"
          data-dragging={isDragging || undefined}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        >
          <input {...getInputProps()} aria-label="Upload receipt file" className="sr-only" disabled={uploading} />

          {uploading ? (
            <div className="flex flex-col items-center justify-center p-4">
              <Loader2 className="size-8 animate-spin text-muted-foreground mb-4" />
              <p className="text-sm font-medium">Uploading receipt...</p>
            </div>
          ) : previewUrl ? (
            <FilePreviewTrigger
              fileUrl={previewUrl}
              fileName={displayFileName}
              className="absolute inset-0 flex items-center justify-center p-4 bg-background cursor-pointer group"
            >
              {isPdf ? (
                <div className="flex flex-col items-center justify-center text-center p-2">
                  <div className="mb-2 flex size-14 items-center justify-center rounded-xl bg-primary/10 text-primary transition-transform group-hover:scale-105">
                    <FileText className="size-8" />
                  </div>
                  <p className="text-sm font-medium text-foreground max-w-[240px] truncate mb-1">{displayFileName}</p>
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground font-medium mb-2">
                    PDF Document
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-primary group-hover:underline">
                    <Eye className="size-3" /> Preview Document
                  </span>
                </div>
              ) : (
                <div className="relative flex size-full items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt={displayFileName}
                    className="mx-auto max-h-full rounded object-contain transition-transform duration-200 group-hover:scale-102"
                    src={previewUrl}
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition-opacity group-hover:opacity-100 rounded-lg">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1.5 text-xs font-semibold shadow-md backdrop-blur-sm">
                      <Eye className="size-3.5" /> Preview Receipt
                    </span>
                  </div>
                </div>
              )}
            </FilePreviewTrigger>
          ) : (
            <div className="flex flex-col items-center justify-center px-4 py-3 text-center">
              <div aria-hidden="true" className="mb-2 flex size-11 shrink-0 items-center justify-center rounded-full border bg-background">
                <UploadIcon className="size-4 opacity-60" />
              </div>
              <p className="mb-1.5 font-medium text-sm">Drop your receipt here</p>
              <p className="text-muted-foreground text-xs">PDF, PNG, JPG or WEBP (max. {MAX_SIZE_MB}MB)</p>
              <Button className="mt-4" onClick={openFileDialog} variant="outline" type="button">
                <UploadIcon aria-hidden="true" className="-ms-1 size-4 opacity-60" /> Select file
              </Button>
            </div>
          )}
        </div>

        {previewUrl && !uploading && (
          <div className="absolute top-4 right-4 z-50">
            <button
              aria-label="Remove receipt"
              className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white outline-none transition-[color,box-shadow] hover:bg-black/80 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              onClick={() => {
                if (first) removeFile(first.id);
                onReceiptUrl("");
              }}
              type="button"
            >
              <XIcon aria-hidden="true" className="size-4" />
            </button>
          </div>
        )}
      </div>

      {(uploadErrors.length > 0 || uploadError) && (
        <div className="flex items-center gap-1 text-destructive text-xs mt-2" role="alert">
          <AlertCircleIcon className="size-3 shrink-0" />
          <span>{uploadErrors[0] || uploadError}</span>
        </div>
      )}
    </div>
  );
}
