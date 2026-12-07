"use client";

import JSZip from "jszip";

export interface PackStickerItem {
  id: string;
  label: string;
  authorHandle: string;
  webpBlob: Blob;
  previewUrl: string;
  sizeBytes: number;
  animated: boolean;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function canShareFile(file: File): boolean {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.share !== "function"
  ) {
    return false;
  }
  if (typeof navigator.canShare === "function") {
    try {
      return navigator.canShare({ files: [file] });
    } catch {
      return false;
    }
  }
  return false;
}

export async function shareFileNative(
  blob: Blob,
  filename: string,
  title: string
): Promise<"shared" | "cancelled" | "unsupported"> {
  const file = new File([blob], filename, {
    type: blob.type || "application/octet-stream",
  });

  if (!canShareFile(file)) {
    return "unsupported";
  }

  try {
    await navigator.share({
      files: [file],
      title,
    });
    return "shared";
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return "cancelled";
    }
    return "unsupported";
  }
}

async function createTrayPngFromWebp(webpBlob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(webpBlob);
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Canvas bağlamı oluşturulamadı.");
  }

  ctx.clearRect(0, 0, 96, 96);
  const scale = Math.min(96 / bitmap.width, 96 / bitmap.height);
  const drawW = bitmap.width * scale;
  const drawH = bitmap.height * scale;
  ctx.drawImage(bitmap, (96 - drawW) / 2, (96 - drawH) / 2, drawW, drawH);
  bitmap.close();

  const pngBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  if (!pngBlob) {
    throw new Error("Paket simgesi (tray.png) oluşturulamadı.");
  }
  return pngBlob;
}

/**
 * Builds a WhatsApp-compatible .wastickers archive (ZIP).
 * When `padToThree` is enabled and fewer than 3 stickers are present, duplicates the
 * first sticker up to 3 entries so mobile Sticker Maker apps accept a single-sticker import immediately.
 */
export async function buildWaStickersPack(
  items: PackStickerItem[],
  packTitle: string,
  packAuthor: string,
  padToThree = false
): Promise<Blob> {
  if (items.length === 0) {
    throw new Error("Pakette en az 1 sticker olmalıdır.");
  }

  const zip = new JSZip();
  zip.file("title.txt", packTitle.trim() || "X Sticker Paketi");
  zip.file("author.txt", packAuthor.trim() || "GifAk");

  const trayPng = await createTrayPngFromWebp(items[0].webpBlob);
  zip.file("tray.png", trayPng);

  const exportList: Blob[] = items.map((i) => i.webpBlob);
  if (padToThree) {
    while (exportList.length < 3) {
      exportList.push(items[0].webpBlob);
    }
  }

  exportList.forEach((blob, index) => {
    zip.file(`${index + 1}.webp`, blob);
  });

  return zip.generateAsync({
    type: "blob",
    mimeType: "application/octet-stream",
    compression: "DEFLATE",
  });
}
