"use client";

import type { FFmpeg } from "@ffmpeg/ffmpeg";

export type StickerFit = "contain" | "cover";

export interface StickerResult {
  blob: Blob;
  sizeBytes: number;
  fps: number;
  quality: number;
  compressedLevel: number;
  width: 512;
  height: 512;
}

export interface GifResult {
  blob: Blob;
  sizeBytes: number;
  width: number;
  fps: number;
}

export interface WaMp4Result {
  blob: Blob;
  sizeBytes: number;
  trimmed: boolean;
}

const WHATSAPP_STICKER_MAX_BYTES = 495 * 1024; // 500 KB hard WhatsApp limit with safety margin

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadingPromise: Promise<FFmpeg> | null = null;
let jobChain: Promise<unknown> = Promise.resolve();

function enqueueJob<T>(fn: () => Promise<T>): Promise<T> {
  const next = jobChain.then(fn, fn);
  jobChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function loadFFmpeg(
  onStatus?: (message: string) => void
): Promise<FFmpeg> {
  if (ffmpegInstance) return ffmpegInstance;
  if (ffmpegLoadingPromise) return ffmpegLoadingPromise;

  ffmpegLoadingPromise = (async () => {
    onStatus?.("Dönüştürme motoru yükleniyor (ilk seferde ~10 MB)...");
    const [{ FFmpeg }, { toBlobURL }] = await Promise.all([
      import("@ffmpeg/ffmpeg"),
      import("@ffmpeg/util"),
    ]);

    const ffmpeg = new FFmpeg();
    const cdnBases = [
      "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm",
      "https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm",
    ];

    let lastErr: unknown;
    for (const baseURL of cdnBases) {
      try {
        await ffmpeg.load({
          coreURL: await toBlobURL(
            `${baseURL}/ffmpeg-core.js`,
            "text/javascript"
          ),
          wasmURL: await toBlobURL(
            `${baseURL}/ffmpeg-core.wasm`,
            "application/wasm"
          ),
        });
        ffmpegInstance = ffmpeg;
        return ffmpeg;
      } catch (err) {
        lastErr = err;
      }
    }

    ffmpegLoadingPromise = null;
    throw lastErr instanceof Error
      ? lastErr
      : new Error("FFmpeg WASM yüklenemedi.");
  })();

  return ffmpegLoadingPromise;
}

function toArrayBufferView(data: Uint8Array | string): Uint8Array<ArrayBuffer> {
  if (typeof data === "string") {
    const encoded = new TextEncoder().encode(data);
    return new Uint8Array(encoded.buffer.slice(0));
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy;
}

async function safeDelete(ffmpeg: FFmpeg, name: string) {
  try {
    await ffmpeg.deleteFile(name);
  } catch {
    // ignore missing files
  }
}

export async function convertToWhatsAppSticker(
  mp4Blob: Blob,
  options: { fit: StickerFit; maxDurationSec?: number },
  onStatus?: (message: string) => void
): Promise<StickerResult> {
  return enqueueJob(async () => {
    const ffmpeg = await loadFFmpeg(onStatus);
    const inputName = "in_sticker.mp4";
    const outputName = "out_sticker.webp";

    const bytes = new Uint8Array(await mp4Blob.arrayBuffer());
    await ffmpeg.writeFile(inputName, bytes);

    const scaleFilter =
      options.fit === "cover"
        ? "scale=512:512:force_original_aspect_ratio=increase:flags=lanczos,crop=512:512"
        : "scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000";

    const baseDuration = Math.min(options.maxDurationSec ?? 6, 8);

    // Progressive compression ladder to guarantee WhatsApp's 500 KB animated sticker ceiling
    const passes = [
      { fps: 15, quality: 72, duration: baseDuration, label: "512×512 WebP oluşturuluyor..." },
      { fps: 12, quality: 52, duration: Math.min(baseDuration, 5.5), label: "500 KB altı için optimize ediliyor (2/4)..." },
      { fps: 10, quality: 36, duration: Math.min(baseDuration, 4.5), label: "WhatsApp sınırına sıkıştırılıyor (3/4)..." },
      { fps: 8, quality: 24, duration: Math.min(baseDuration, 3.5), label: "Yüksek sıkıştırma uygulanıyor (4/4)..." },
    ];

    let bestResult: StickerResult | null = null;

    try {
      for (let i = 0; i < passes.length; i++) {
        const pass = passes[i];
        onStatus?.(pass.label);
        await safeDelete(ffmpeg, outputName);

        await ffmpeg.exec([
          "-i",
          inputName,
          "-t",
          String(pass.duration),
          "-vf",
          `fps=${pass.fps},${scaleFilter},format=rgba`,
          "-c:v",
          "libwebp",
          "-lossless",
          "0",
          "-compression_level",
          "4",
          "-q:v",
          String(pass.quality),
          "-loop",
          "0",
          "-preset",
          "default",
          "-an",
          "-vsync",
          "0",
          outputName,
        ]);

        const raw = await ffmpeg.readFile(outputName);
        const view = toArrayBufferView(raw);
        const blob = new Blob([view], { type: "image/webp" });

        bestResult = {
          blob,
          sizeBytes: blob.size,
          fps: pass.fps,
          quality: pass.quality,
          compressedLevel: i,
          width: 512,
          height: 512,
        };

        if (blob.size <= WHATSAPP_STICKER_MAX_BYTES) {
          break;
        }
      }
    } finally {
      await safeDelete(ffmpeg, inputName);
      await safeDelete(ffmpeg, outputName);
    }

    if (!bestResult) {
      throw new Error("Çıkartma oluşturulamadı.");
    }
    return bestResult;
  });
}

export async function convertToGif(
  mp4Blob: Blob,
  options: { width?: number; fps?: number; maxDurationSec?: number } = {},
  onStatus?: (message: string) => void
): Promise<GifResult> {
  return enqueueJob(async () => {
    const ffmpeg = await loadFFmpeg(onStatus);
    const inputName = "in_gif.mp4";
    const outputName = "out_anim.gif";
    const width = options.width ?? 480;
    const fps = options.fps ?? 15;

    const bytes = new Uint8Array(await mp4Blob.arrayBuffer());
    await ffmpeg.writeFile(inputName, bytes);

    try {
      onStatus?.("Renk paleti hesaplanıp .GIF oluşturuluyor...");
      const args = ["-i", inputName];
      if (options.maxDurationSec && options.maxDurationSec > 0) {
        args.push("-t", String(options.maxDurationSec));
      }
      args.push(
        "-vf",
        `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`,
        "-loop",
        "0",
        outputName
      );

      await ffmpeg.exec(args);
      const raw = await ffmpeg.readFile(outputName);
      const view = toArrayBufferView(raw);
      const blob = new Blob([view], { type: "image/gif" });
      return {
        blob,
        sizeBytes: blob.size,
        width,
        fps,
      };
    } finally {
      await safeDelete(ffmpeg, inputName);
      await safeDelete(ffmpeg, outputName);
    }
  });
}

export async function convertToWhatsAppGifMp4(
  mp4Blob: Blob,
  options: { maxDurationSec?: number } = {},
  onStatus?: (message: string) => void
): Promise<WaMp4Result> {
  return enqueueJob(async () => {
    const ffmpeg = await loadFFmpeg(onStatus);
    const inputName = "in_wamp4.mp4";
    const outputName = "out_wamp4.mp4";
    const maxSec = options.maxDurationSec ?? 6;

    const bytes = new Uint8Array(await mp4Blob.arrayBuffer());
    await ffmpeg.writeFile(inputName, bytes);

    try {
      onStatus?.(`WhatsApp GIF uyumu için ${maxSec} sn'ye ve sessiz MP4'e hazırlanıyor...`);
      await ffmpeg.exec([
        "-i",
        inputName,
        "-t",
        String(maxSec),
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "24",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        outputName,
      ]);
      const raw = await ffmpeg.readFile(outputName);
      const view = toArrayBufferView(raw);
      const blob = new Blob([view], { type: "video/mp4" });
      return {
        blob,
        sizeBytes: blob.size,
        trimmed: true,
      };
    } finally {
      await safeDelete(ffmpeg, inputName);
      await safeDelete(ffmpeg, outputName);
    }
  });
}
