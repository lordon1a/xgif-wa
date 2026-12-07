"use client";

import type { FFmpeg } from "@ffmpeg/ffmpeg";

export type StickerFit = "cover" | "contain";

export interface StickerResult {
  blob: Blob;
  sizeBytes: number;
  limitBytes: number;
  fps: number | null;
  quality: number;
  animated: boolean;
  width: 512;
  height: 512;
}

export interface GifResult {
  blob: Blob;
  sizeBytes: number;
  width: number;
  fps: number;
}

const ANIMATED_STICKER_MAX_BYTES = 492 * 1024; // WhatsApp 500 KB ceiling
const STATIC_STICKER_MAX_BYTES = 96 * 1024; // WhatsApp 100 KB ceiling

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
    onStatus?.("Sticker motoru yükleniyor (ilk seferde, tarayıcıda önbelleklenir)...");
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");

    const ffmpeg = new FFmpeg();
    const origin = window.location.origin;

    try {
      await ffmpeg.load({
        classWorkerURL: `${origin}/ffmpeg/worker.js`,
        coreURL: `${origin}/ffmpeg/ffmpeg-core.js`,
        wasmURL: `${origin}/ffmpeg/ffmpeg-core.wasm`,
      });
      ffmpegInstance = ffmpeg;
      return ffmpeg;
    } catch (err) {
      ffmpegLoadingPromise = null;
      const detail =
        err instanceof Error
          ? err.message
          : typeof err === "string"
          ? err
          : "FFmpeg WASM başlatılamadı.";
      throw new Error(`Sticker motoru yüklenemedi: ${detail}`);
    }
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
    // ignore missing
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

async function buildRoundedMaskPng(
  fit: StickerFit,
  srcW: number,
  srcH: number,
  radiusPx: number
): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Maske oluşturulamadı.");

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, 512, 512);

  let x = 0;
  let y = 0;
  let w = 512;
  let h = 512;

  if (fit === "contain" && srcW > 0 && srcH > 0) {
    const scale = Math.min(512 / srcW, 512 / srcH);
    w = Math.max(16, Math.round(srcW * scale));
    h = Math.max(16, Math.round(srcH * scale));
    x = Math.floor((512 - w) / 2);
    y = Math.floor((512 - h) / 2);
  }

  ctx.fillStyle = "#ffffff";
  drawRoundedRectPath(ctx, x, y, w, h, radiusPx);
  ctx.fill();

  const pngBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  if (!pngBlob) throw new Error("Maske PNG dışa aktarılamadı.");
  return new Uint8Array(await pngBlob.arrayBuffer());
}

/**
 * Instant static 512x512 WhatsApp sticker (< 100 KB) from an X photo using Canvas.
 */
export async function convertPhotoToWhatsAppSticker(
  imageBlob: Blob,
  options: { fit: StickerFit; rounded: boolean }
): Promise<StickerResult> {
  const bitmap = await createImageBitmap(imageBlob);
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Canvas bağlamı açılamadı.");
  }

  ctx.clearRect(0, 0, 512, 512);

  if (options.fit === "cover") {
    const scale = Math.max(512 / bitmap.width, 512 / bitmap.height);
    const drawW = bitmap.width * scale;
    const drawH = bitmap.height * scale;
    const dx = (512 - drawW) / 2;
    const dy = (512 - drawH) / 2;

    if (options.rounded) {
      drawRoundedRectPath(ctx, 0, 0, 512, 512, 56);
      ctx.clip();
    }
    ctx.drawImage(bitmap, dx, dy, drawW, drawH);
  } else {
    const scale = Math.min(512 / bitmap.width, 512 / bitmap.height);
    const drawW = Math.round(bitmap.width * scale);
    const drawH = Math.round(bitmap.height * scale);
    const dx = Math.floor((512 - drawW) / 2);
    const dy = Math.floor((512 - drawH) / 2);

    if (options.rounded) {
      drawRoundedRectPath(ctx, dx, dy, drawW, drawH, 42);
      ctx.clip();
    }
    ctx.drawImage(bitmap, dx, dy, drawW, drawH);
  }
  bitmap.close();

  const qualities = [0.9, 0.78, 0.65, 0.5, 0.35];
  let bestBlob: Blob | null = null;
  let usedQ = 90;

  for (const q of qualities) {
    const candidate = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", q)
    );
    if (!candidate) continue;
    bestBlob = candidate;
    usedQ = Math.round(q * 100);
    if (candidate.size <= STATIC_STICKER_MAX_BYTES) break;
  }

  if (!bestBlob) {
    throw new Error("Tarayıcı WebP çıktısını desteklemiyor.");
  }

  return {
    blob: bestBlob,
    sizeBytes: bestBlob.size,
    limitBytes: 100 * 1024,
    fps: null,
    quality: usedQ,
    animated: false,
    width: 512,
    height: 512,
  };
}

/**
 * Animated 512x512 WhatsApp sticker (< 500 KB) from an X GIF or video via FFmpeg WASM.
 */
export async function convertToWhatsAppSticker(
  mp4Blob: Blob,
  options: {
    fit: StickerFit;
    rounded: boolean;
    maxDurationSec: number;
    srcWidth: number;
    srcHeight: number;
  },
  onStatus?: (message: string) => void
): Promise<StickerResult> {
  return enqueueJob(async () => {
    const ffmpeg = await loadFFmpeg(onStatus);
    const inputName = "in_sticker.mp4";
    const maskName = "mask_sticker.png";
    const outputName = "out_sticker.webp";

    const bytes = new Uint8Array(await mp4Blob.arrayBuffer());
    await ffmpeg.writeFile(inputName, bytes);

    let useMask = false;
    if (options.rounded) {
      try {
        const maskBytes = await buildRoundedMaskPng(
          options.fit,
          options.srcWidth,
          options.srcHeight,
          options.fit === "cover" ? 56 : 42
        );
        await ffmpeg.writeFile(maskName, maskBytes);
        useMask = true;
      } catch {
        useMask = false;
      }
    }

    const scaleFilter =
      options.fit === "cover"
        ? "scale=512:512:force_original_aspect_ratio=increase:flags=lanczos,crop=512:512"
        : "scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000";

    const baseDuration = Math.min(Math.max(options.maxDurationSec, 1.5), 8);

    // Progressive compression ladder to guarantee WhatsApp's 500 KB animated sticker ceiling
    const passes = [
      {
        fps: 15,
        quality: 74,
        duration: baseDuration,
        label: "512×512 hareketli sticker üretiliyor...",
      },
      {
        fps: 12,
        quality: 54,
        duration: Math.min(baseDuration, 5.5),
        label: "500 KB sınırına sığdırılıyor (2/4)...",
      },
      {
        fps: 10,
        quality: 38,
        duration: Math.min(baseDuration, 4.5),
        label: "WhatsApp sticker sıkıştırması uygulanıyor (3/4)...",
      },
      {
        fps: 8,
        quality: 24,
        duration: Math.min(baseDuration, 3.5),
        label: "Maksimum sıkıştırma uygulanıyor (4/4)...",
      },
    ];

    let bestResult: StickerResult | null = null;

    try {
      for (let i = 0; i < passes.length; i++) {
        const pass = passes[i];
        onStatus?.(pass.label);
        await safeDelete(ffmpeg, outputName);

        const args = ["-i", inputName];
        if (useMask) {
          args.push(
            "-i",
            maskName,
            "-t",
            String(pass.duration),
            "-filter_complex",
            `[0:v]fps=${pass.fps},${scaleFilter},format=rgba[v];[1:v]format=gray[m];[v][m]alphamerge,format=yuva420p[out]`,
            "-map",
            "[out]"
          );
        } else {
          args.push(
            "-t",
            String(pass.duration),
            "-vf",
            `fps=${pass.fps},${scaleFilter},format=yuva420p`
          );
        }

        args.push(
          "-c:v",
          "libwebp",
          "-pix_fmt",
          "yuva420p",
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
          outputName
        );

        let exitCode = await ffmpeg.exec(args);

        // Fallback without rounded mask if alphamerge fails on an unusual stream
        if (exitCode !== 0 && useMask) {
          useMask = false;
          await safeDelete(ffmpeg, outputName);
          exitCode = await ffmpeg.exec([
            "-i",
            inputName,
            "-t",
            String(pass.duration),
            "-vf",
            `fps=${pass.fps},${scaleFilter},format=yuva420p`,
            "-c:v",
            "libwebp",
            "-pix_fmt",
            "yuva420p",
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
        }

        if (exitCode !== 0) {
          throw new Error(`FFmpeg dönüştürme hatası (kod ${exitCode}).`);
        }

        const raw = await ffmpeg.readFile(outputName);
        const view = toArrayBufferView(raw);
        const blob = new Blob([view], { type: "image/webp" });

        bestResult = {
          blob,
          sizeBytes: blob.size,
          limitBytes: 500 * 1024,
          fps: pass.fps,
          quality: pass.quality,
          animated: true,
          width: 512,
          height: 512,
        };

        if (blob.size <= ANIMATED_STICKER_MAX_BYTES) {
          break;
        }
      }
    } finally {
      await safeDelete(ffmpeg, inputName);
      await safeDelete(ffmpeg, maskName);
      await safeDelete(ffmpeg, outputName);
    }

    if (!bestResult) {
      throw new Error("Sticker oluşturulamadı.");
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
      onStatus?.(".GIF oluşturuluyor...");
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
