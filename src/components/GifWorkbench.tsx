"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ClipboardPaste,
  Download,
  ExternalLink,
  Film,
  Layers,
  Loader2,
  Package,
  Plus,
  Scissors,
  Share2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { ResolvedTweet, TweetMediaItem } from "@/lib/twitter";
import {
  convertToGif,
  convertToWhatsAppGifMp4,
  convertToWhatsAppSticker,
  type GifResult,
  type StickerFit,
  type StickerResult,
} from "@/lib/converter";
import {
  buildWaStickersPack,
  downloadBlob,
  formatBytes,
  shareFileNative,
  type PackStickerItem,
} from "@/lib/wastickers";

interface GifWorkbenchProps {
  initialQuery?: string;
}

type StageMode = "wa-gif" | "wa-sticker" | "raw";
type GuideTab = "mobile-gif" | "sticker" | "desktop";

function buildProxyUrl(
  mp4Url: string,
  opts?: { download?: boolean; filename?: string }
): string {
  const params = new URLSearchParams({ url: mp4Url });
  if (opts?.download) params.set("download", "1");
  if (opts?.filename) params.set("filename", opts.filename);
  return `/api/media?${params.toString()}`;
}

export default function GifWorkbench({ initialQuery = "" }: GifWorkbenchProps) {
  const [urlInput, setUrlInput] = useState(initialQuery);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [tweet, setTweet] = useState<ResolvedTweet | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [measuredDuration, setMeasuredDuration] = useState<number | null>(null);
  const [stageMode, setStageMode] = useState<StageMode>("wa-gif");
  const [showChecker, setShowChecker] = useState(false);

  // Sticker options & output
  const [stickerFit, setStickerFit] = useState<StickerFit>("contain");
  const [stickerResult, setStickerResult] = useState<StickerResult | null>(null);
  const [stickerPreviewUrl, setStickerPreviewUrl] = useState<string | null>(null);

  // GIF output
  const [gifResult, setGifResult] = useState<GifResult | null>(null);

  // Active conversion status
  const [busyAction, setBusyAction] = useState<
    null | "wa-share" | "sticker" | "gif" | "pack"
  >(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    kind: "ok" | "info" | "err";
    text: string;
  } | null>(null);

  // Sticker pack queue (.wastickers)
  const [packItems, setPackItems] = useState<PackStickerItem[]>([]);
  const [packTitle, setPackTitle] = useState("X GIF Paketim");
  const [packAuthor, setPackAuthor] = useState("GifAk");
  const [packOpen, setPackOpen] = useState(false);

  // Environment capabilities
  const [supportsFileShare, setSupportsFileShare] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>("mobile-gif");
  const [siteHost, setSiteHost] = useState("xgif-wa.vercel.app");

  // Cached raw MP4 blobs keyed by media.mp4Url
  const blobCacheRef = useRef<Map<string, Blob>>(new Map());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const packSectionRef = useRef<HTMLElement | null>(null);

  const activeMedia: TweetMediaItem | null = useMemo(() => {
    if (!tweet || tweet.media.length === 0) return null;
    return tweet.media[selectedIndex] ?? tweet.media[0];
  }, [tweet, selectedIndex]);

  const effectiveDuration = activeMedia?.durationSec ?? measuredDuration;
  const needsTrimForWaGif =
    effectiveDuration !== null && effectiveDuration > 6.05;

  const showToast = useCallback(
    (kind: "ok" | "info" | "err", text: string) => {
      setToast({ kind, text });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Detect Web Share API file support + host on client mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    setSiteHost(window.location.host);
    try {
      const probe = new File([new Uint8Array([0])], "probe.mp4", {
        type: "video/mp4",
      });
      const can =
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [probe] });
      setSupportsFileShare(can);
      setGuideTab(can ? "mobile-gif" : "desktop");
    } catch {
      setSupportsFileShare(false);
      setGuideTab("desktop");
    }
  }, []);

  // Clean up sticker preview object URL on change
  useEffect(() => {
    return () => {
      if (stickerPreviewUrl) URL.revokeObjectURL(stickerPreviewUrl);
    };
  }, [stickerPreviewUrl]);

  // Reset per-media derived outputs when active media changes
  useEffect(() => {
    setMeasuredDuration(null);
    setStickerResult(null);
    setStickerPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setGifResult(null);
    setStageMode("wa-gif");
  }, [activeMedia?.mp4Url]);

  const resolveUrl = useCallback(async (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned) {
      setResolveError("Bir X (Twitter) gönderi bağlantısı yapıştır.");
      return;
    }

    setResolving(true);
    setResolveError(null);
    setToast(null);

    try {
      const res = await fetch(
        `/api/resolve?url=${encodeURIComponent(cleaned)}`,
        { cache: "no-store" }
      );
      const data = (await res.json()) as {
        tweet?: ResolvedTweet;
        error?: string;
      };

      if (!res.ok || !data.tweet) {
        setTweet(null);
        setResolveError(
          data.error || "Gönderi çözümlenemedi. Bağlantıyı kontrol et."
        );
        return;
      }

      setTweet(data.tweet);
      setSelectedIndex(0);
    } catch {
      setTweet(null);
      setResolveError(
        "Sunucuya ulaşılamadı. İnternet bağlantını kontrol edip tekrar dene."
      );
    } finally {
      setResolving(false);
    }
  }, []);

  // Auto-resolve if page opened with initialQuery (e.g. URL swap shortcut)
  const didAutoResolveRef = useRef(false);
  useEffect(() => {
    if (initialQuery && !didAutoResolveRef.current) {
      didAutoResolveRef.current = true;
      resolveUrl(initialQuery);
    }
  }, [initialQuery, resolveUrl]);

  // Global paste listener for effortless one-step pasting
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const text = e.clipboardData?.getData("text")?.trim();
      if (text && /(x\.com|twitter\.com|t\.co|status\/\d+)/i.test(text)) {
        setUrlInput(text);
        resolveUrl(text);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [resolveUrl]);

  const fetchMediaBlob = useCallback(async (media: TweetMediaItem): Promise<Blob> => {
    const cached = blobCacheRef.current.get(media.mp4Url);
    if (cached) return cached;

    const res = await fetch(buildProxyUrl(media.mp4Url));
    if (!res.ok) {
      throw new Error("Medya dosyası X sunucusundan indirilemedi.");
    }
    const blob = await res.blob();
    blobCacheRef.current.set(media.mp4Url, blob);
    return blob;
  }, []);

  const handlePasteButton = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        showToast("info", "Panoda yapıştırılacak bağlantı bulunamadı.");
        return;
      }
      setUrlInput(clip.trim());
      resolveUrl(clip.trim());
    } catch {
      inputRef.current?.focus();
      showToast("info", "Tarayıcı pano izni vermedi; kutuya Ctrl+V ile yapıştır.");
    }
  };

  const baseFileSlug = useMemo(() => {
    if (!tweet) return "xgif";
    const handle = tweet.authorHandle.replace(/[^a-zA-Z0-9_]/g, "") || "x";
    return `${handle}_${tweet.id.slice(-6)}`;
  }, [tweet]);

  const handleWhatsAppGifTransfer = async () => {
    if (!activeMedia || busyAction) return;
    setBusyAction("wa-share");
    setStatusMessage("Medya hazırlanıyor...");

    try {
      const rawBlob = await fetchMediaBlob(activeMedia);
      let finalBlob = rawBlob;

      if (needsTrimForWaGif) {
        const res = await convertToWhatsAppGifMp4(
          rawBlob,
          { maxDurationSec: 6 },
          setStatusMessage
        );
        finalBlob = res.blob;
      }

      const filename = `${baseFileSlug}_whatsapp_gif.mp4`;
      if (supportsFileShare) {
        setStatusMessage("Paylaşım ekranı açılıyor...");
        const outcome = await shareFileNative(
          finalBlob,
          filename,
          "WhatsApp'ta GIF olarak paylaş"
        );
        if (outcome === "shared") {
          showToast(
            "ok",
            "Paylaşım açıldı. WhatsApp'ta kişi seçip sağ üstten GIF seçeneğini açabilirsin."
          );
          return;
        }
        if (outcome === "cancelled") {
          showToast("info", "Paylaşım iptal edildi.");
          return;
        }
      }

      downloadBlob(finalBlob, filename);
      showToast(
        "ok",
        needsTrimForWaGif
          ? "6 sn sessiz MP4 indirildi. WhatsApp Web sohbetine sürükleyip bırak."
          : "WhatsApp uyumlu MP4 indirildi. WhatsApp Web sohbetine sürükleyip bırak."
      );
    } catch (err) {
      showToast(
        "err",
        err instanceof Error ? err.message : "Aktarım sırasında hata oluştu."
      );
    } finally {
      setBusyAction(null);
      setStatusMessage(null);
    }
  };

  const handleCreateSticker = async (fitOverride?: StickerFit) => {
    if (!activeMedia || busyAction) return;
    const fitToUse = fitOverride ?? stickerFit;
    setBusyAction("sticker");
    setStatusMessage("Medya indiriliyor...");

    try {
      const rawBlob = await fetchMediaBlob(activeMedia);
      const result = await convertToWhatsAppSticker(
        rawBlob,
        { fit: fitToUse, maxDurationSec: 6 },
        setStatusMessage
      );

      const preview = URL.createObjectURL(result.blob);
      setStickerResult(result);
      setStickerPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return preview;
      });
      setStageMode("wa-sticker");

      const underLimit = result.sizeBytes <= 500 * 1024;
      showToast(
        underLimit ? "ok" : "info",
        underLimit
          ? `512×512 çıkartma hazır (${formatBytes(result.sizeBytes)}). WhatsApp 500 KB sınırına uygun.`
          : `Çıkartma oluşturuldu (${formatBytes(result.sizeBytes)}). Bazı sürümler 500 KB üzerini reddedebilir.`
      );
    } catch (err) {
      showToast(
        "err",
        err instanceof Error
          ? err.message
          : "Hareketli çıkartma dönüştürülemedi."
      );
    } finally {
      setBusyAction(null);
      setStatusMessage(null);
    }
  };

  const handleExportStickerSingle = async (mode: "share" | "download") => {
    if (!stickerResult) return;
    const filename = `${baseFileSlug}_sticker_512.webp`;
    if (mode === "share" && supportsFileShare) {
      const outcome = await shareFileNative(
        stickerResult.blob,
        filename,
        "WhatsApp Hareketli Çıkartma"
      );
      if (outcome === "shared") {
        showToast("ok", "Çıkartma paylaşıldı.");
        return;
      }
      if (outcome === "cancelled") return;
    }
    downloadBlob(stickerResult.blob, filename);
    showToast(
      "ok",
      "512×512 .webp indirildi. WhatsApp Web çıkartma oluşturucusuna veya Sticker Maker'a ekleyebilirsin."
    );
  };

  const handleAddStickerToPack = () => {
    if (!stickerResult || !tweet || !activeMedia) return;
    const itemId = `${activeMedia.id}_${stickerFit}_${Date.now()}`;
    const previewUrl = URL.createObjectURL(stickerResult.blob);
    setPackItems((prev) => [
      ...prev,
      {
        id: itemId,
        label: `@${tweet.authorHandle}`,
        authorHandle: tweet.authorHandle,
        webpBlob: stickerResult.blob,
        previewUrl,
        sizeBytes: stickerResult.sizeBytes,
      },
    ]);
    setPackOpen(true);
    showToast("ok", "Çıkartma pakete eklendi.");
  };

  const handleRemovePackItem = (id: string) => {
    setPackItems((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleExportPack = async (mode: "download" | "share") => {
    if (packItems.length === 0 || busyAction) return;
    setBusyAction("pack");
    setStatusMessage(".wastickers paketi hazırlanıyor...");
    try {
      const packBlob = await buildWaStickersPack(
        packItems,
        packTitle,
        packAuthor
      );
      const slug =
        packTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/gi, "-")
          .replace(/^-|-$/g, "") || "gifak-paketi";
      const filename = `${slug}.wastickers`;

      if (mode === "share" && supportsFileShare) {
        const outcome = await shareFileNative(
          packBlob,
          filename,
          `${packTitle} (.wastickers)`
        );
        if (outcome === "shared") {
          showToast(
            "ok",
            "Paket paylaşıldı. Sticker Maker ile açıp 'WhatsApp'a Ekle'ye bas."
          );
          return;
        }
        if (outcome === "cancelled") return;
      }

      downloadBlob(packBlob, filename);
      showToast(
        "ok",
        `${filename} indirildi (${formatBytes(packBlob.size)}). Mobilde Sticker Maker ile açınca WhatsApp'a eklenir.`
      );
    } catch (err) {
      showToast(
        "err",
        err instanceof Error ? err.message : "Paket oluşturulamadı."
      );
    } finally {
      setBusyAction(null);
      setStatusMessage(null);
    }
  };

  const handleConvertAndDownloadGif = async () => {
    if (!activeMedia || busyAction) return;
    if (gifResult) {
      downloadBlob(gifResult.blob, `${baseFileSlug}.gif`);
      showToast("ok", "Gerçek .GIF tekrar indirildi.");
      return;
    }

    setBusyAction("gif");
    setStatusMessage("Medya indiriliyor...");
    try {
      const rawBlob = await fetchMediaBlob(activeMedia);
      const res = await convertToGif(
        rawBlob,
        {
          width: Math.min(activeMedia.width, 480),
          fps: 15,
          maxDurationSec: effectiveDuration && effectiveDuration > 12 ? 12 : undefined,
        },
        setStatusMessage
      );
      setGifResult(res);
      downloadBlob(res.blob, `${baseFileSlug}.gif`);
      showToast(
        "ok",
        `Gerçek .GIF indirildi (${formatBytes(res.sizeBytes)}).`
      );
    } catch (err) {
      showToast(
        "err",
        err instanceof Error ? err.message : ".GIF dönüştürülemedi."
      );
    } finally {
      setBusyAction(null);
      setStatusMessage(null);
    }
  };

  const handleDirectMp4Download = () => {
    if (!activeMedia) return;
    const href = buildProxyUrl(activeMedia.mp4Url, {
      download: true,
      filename: `${baseFileSlug}.mp4`,
    });
    const a = document.createElement("a");
    a.href = href;
    a.download = `${baseFileSlug}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast("ok", "Orijinal MP4 indirme başlatıldı.");
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-[var(--line)] bg-[var(--surface)]/90 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#128C4A] flex items-center justify-center text-white font-display font-bold text-sm tracking-tight">
              GA
            </div>
            <span className="font-display font-bold text-lg tracking-tight text-[var(--ink)]">
              GifAk
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => {
                setPackOpen((v) => !v);
                setTimeout(
                  () =>
                    packSectionRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    }),
                  50
                );
              }}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                packItems.length > 0
                  ? "border-[#128C4A] bg-[var(--wa-soft)] text-[#0E6A37]"
                  : "border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--line-strong)] hover:text-[var(--ink)]"
              }`}
            >
              <Package className="w-4 h-4" />
              <span>Çıkartma Paketi</span>
              <span className="tabular-nums font-display font-semibold px-1.5 py-0.5 rounded bg-white/80 text-xs text-[var(--ink)]">
                {packItems.length}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        {/* Hero + Input Rail */}
        <section className="space-y-5">
          <div className="max-w-2xl space-y-2.5">
            <h1 className="font-display font-bold text-3xl sm:text-5xl tracking-tight leading-[1.08] text-[var(--ink)]">
              X&apos;teki GIF&apos;i al, WhatsApp&apos;a hazırla.
            </h1>
            <p className="text-base sm:text-lg text-[var(--muted)] leading-relaxed">
              Gönderi bağlantısını yapıştır; WhatsApp&apos;a hazır GIF (MP4),
              512×512 hareketli çıkartma veya gerçek .gif olarak saniyeler içinde
              aktar.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              resolveUrl(urlInput);
            }}
            className="bg-[var(--surface)] border border-[var(--line-strong)] rounded-xl p-2 flex flex-col sm:flex-row gap-2 focus-within:border-[#128C4A] focus-within:ring-2 focus-within:ring-[#128C4A]/15 transition-all"
          >
            <div className="flex-1 flex items-center gap-2 px-2">
              <input
                ref={inputRef}
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://x.com/kullanici/status/..."
                aria-label="X gönderi bağlantısı"
                className="w-full py-2.5 bg-transparent text-[var(--ink)] placeholder:text-[var(--muted)]/70 focus:outline-none text-base"
              />
              {urlInput && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput("");
                    setResolveError(null);
                    inputRef.current?.focus();
                  }}
                  aria-label="Bağlantıyı temizle"
                  className="p-1.5 rounded-md text-[var(--muted)] hover:bg-black/5 hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePasteButton}
                disabled={resolving}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[var(--line)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--canvas)] transition-colors cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4 text-[var(--muted)]" />
                <span>Yapıştır</span>
              </button>

              <button
                type="submit"
                disabled={resolving}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#128C4A] hover:bg-[#0E733C] disabled:opacity-60 text-white font-display font-semibold text-sm sm:text-base transition-colors cursor-pointer"
              >
                {resolving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Getiriliyor</span>
                  </>
                ) : (
                  <span>GIF&apos;i Getir</span>
                )}
              </button>
            </div>
          </form>

          {/* Shortcut tip */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[var(--muted)]">
            <p>
              Hızlı yol: X linkinde{" "}
              <code className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)]">
                x.com
              </code>{" "}
              yerine{" "}
              <code className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] text-[#0E6A37]">
                {siteHost}
              </code>{" "}
              yazarak doğrudan buraya açabilirsin.
            </p>
            <p className="hidden sm:block">
              Dönüştürmeler cihazında çalışır, dosyalar sunucuda saklanmaz.
            </p>
          </div>

          {resolveError && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 flex items-start justify-between gap-3"
            >
              <span>{resolveError}</span>
              <button
                type="button"
                onClick={() => setResolveError(null)}
                className="text-red-700 hover:text-red-950 cursor-pointer"
                aria-label="Uyarıyı kapat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {toast && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
                toast.kind === "ok"
                  ? "border-[#128C4A]/40 bg-[var(--wa-soft)] text-[#0C5A2F]"
                  : toast.kind === "err"
                  ? "border-red-300 bg-red-50 text-red-900"
                  : "border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)]"
              }`}
            >
              <span className="flex items-center gap-2">
                {toast.kind === "ok" && (
                  <Check className="w-4 h-4 shrink-0 text-[#128C4A]" />
                )}
                {toast.text}
              </span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="opacity-70 hover:opacity-100 cursor-pointer"
                aria-label="Bildirimi kapat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>

        {/* Active Tweet Workbench */}
        {tweet && activeMedia && (
          <section className="bg-[var(--surface)] border border-[var(--line-strong)] rounded-2xl overflow-hidden">
            {/* Tweet Header Bar */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-3 bg-[#FCFDFC]">
              <div className="flex items-center gap-3 min-w-0">
                {tweet.authorAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={buildProxyUrl(tweet.authorAvatar)}
                    alt={tweet.authorName}
                    className="w-9 h-9 rounded-full object-cover border border-[var(--line)] shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-[var(--wa-soft)] text-[#0E6A37] font-display font-bold flex items-center justify-center shrink-0">
                    {tweet.authorHandle.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-[var(--ink)] truncate">
                      {tweet.authorName}
                    </span>
                    <span className="text-xs text-[var(--muted)]">
                      @{tweet.authorHandle}
                    </span>
                    {activeMedia.fromQuote && (
                      <span className="text-xs px-2 py-0.5 rounded bg-[var(--amber-soft)] text-[var(--amber)] font-medium">
                        Alıntı gönderiden
                      </span>
                    )}
                  </div>
                  {tweet.text && (
                    <p className="text-xs text-[var(--muted)] truncate max-w-md">
                      {tweet.text}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {tweet.media.length > 1 && (
                  <div className="flex items-center gap-1 bg-[var(--canvas)] p-1 rounded-lg border border-[var(--line)]">
                    {tweet.media.map((m, idx) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedIndex(idx)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          idx === selectedIndex
                            ? "bg-[var(--ink)] text-white"
                            : "text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {m.kind === "gif" ? "GIF" : "Video"} {idx + 1}
                      </button>
                    ))}
                  </div>
                )}

                <a
                  href={tweet.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] px-2.5 py-1.5 rounded-lg border border-[var(--line)]"
                >
                  <span>X&apos;te aç</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            {/* Split Stage: Live Preview (Left) + Export Actions (Right) */}
            <div className="grid grid-cols-1 lg:grid-cols-12">
              {/* Left: Live WhatsApp Preview Stage */}
              <div className="lg:col-span-6 p-4 sm:p-6 border-b lg:border-b-0 lg:border-r border-[var(--line)] flex flex-col gap-4 bg-[#FAFCFB]">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setStageMode("wa-gif")}
                      className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        stageMode === "wa-gif"
                          ? "bg-[#128C4A] text-white"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      WhatsApp GIF
                    </button>
                    <button
                      type="button"
                      onClick={() => setStageMode("wa-sticker")}
                      className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        stageMode === "wa-sticker"
                          ? "bg-[#128C4A] text-white"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Çıkartma (512×512)
                    </button>
                    <button
                      type="button"
                      onClick={() => setStageMode("raw")}
                      className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        stageMode === "raw"
                          ? "bg-[var(--ink)] text-white"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Ham Medya
                    </button>
                  </div>

                  {stageMode === "wa-sticker" && stickerPreviewUrl && (
                    <button
                      type="button"
                      onClick={() => setShowChecker((v) => !v)}
                      className="text-xs text-[var(--muted)] hover:text-[var(--ink)] underline underline-offset-2 cursor-pointer"
                    >
                      {showChecker ? "Sohbet arka planı" : "Şeffaflığı gör"}
                    </button>
                  )}
                </div>

                {/* Preview Canvas */}
                {stageMode === "raw" ? (
                  <div className="rounded-xl overflow-hidden bg-[#0F1A17] border border-[var(--line)] flex items-center justify-center min-h-[280px] max-h-[420px]">
                    <video
                      key={activeMedia.mp4Url}
                      src={buildProxyUrl(activeMedia.mp4Url)}
                      poster={
                        activeMedia.thumbnailUrl
                          ? buildProxyUrl(activeMedia.thumbnailUrl)
                          : undefined
                      }
                      autoPlay
                      loop
                      muted
                      playsInline
                      controls
                      onLoadedMetadata={(e) => {
                        const d = e.currentTarget.duration;
                        if (Number.isFinite(d) && d > 0) {
                          setMeasuredDuration(Number(d.toFixed(2)));
                        }
                      }}
                      className="max-h-[400px] w-full object-contain"
                    />
                  </div>
                ) : stageMode === "wa-sticker" ? (
                  <div
                    className={`rounded-xl border border-[var(--line)] min-h-[300px] p-5 flex flex-col items-end justify-center relative overflow-hidden ${
                      showChecker ? "checker-bg" : "wa-stage-bg"
                    }`}
                  >
                    {stickerPreviewUrl && stickerResult ? (
                      <div className="flex flex-col items-end gap-1.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={stickerPreviewUrl}
                          alt="512x512 WhatsApp hareketli çıkartma önizlemesi"
                          className="w-48 h-48 sm:w-56 sm:h-56 object-contain drop-shadow-sm"
                        />
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-black/55 text-white tabular-nums">
                          512×512 WebP • {formatBytes(stickerResult.sizeBytes)} •{" "}
                          {stickerResult.fps} fps
                        </span>
                      </div>
                    ) : (
                      <div className="w-full flex flex-col items-center justify-center text-center gap-3 py-6">
                        <div className="w-44 h-44 rounded-xl border-2 border-dashed border-[#0F1A17]/25 bg-white/60 overflow-hidden flex items-center justify-center">
                          <video
                            key={`stk-prev-${activeMedia.mp4Url}`}
                            src={buildProxyUrl(activeMedia.mp4Url)}
                            autoPlay
                            loop
                            muted
                            playsInline
                            onLoadedMetadata={(e) => {
                              const d = e.currentTarget.duration;
                              if (Number.isFinite(d) && d > 0) {
                                setMeasuredDuration(Number(d.toFixed(2)));
                              }
                            }}
                            className={`w-full h-full ${
                              stickerFit === "cover"
                                ? "object-cover"
                                : "object-contain"
                            }`}
                          />
                        </div>
                        <p className="text-xs text-[#2E3D37] max-w-xs">
                          Sağdan <strong>Çıkartma Oluştur</strong> dediğinde
                          gerçek 512×512 şeffaf WebP çıktısını burada
                          göreceksin.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  /* Authentic WhatsApp Chat Bubble Preview */
                  <div className="rounded-xl border border-[var(--line)] wa-stage-bg p-4 sm:p-5 min-h-[300px] flex flex-col justify-between gap-3">
                    <div className="self-start max-w-[82%] bg-white rounded-xl rounded-tl-sm px-3 py-2 text-xs text-[var(--ink)] shadow-xs">
                      Şu tepki GIF&apos;ini atsana 😄
                    </div>

                    <div className="self-end max-w-[86%] bg-[var(--wa-bubble)] rounded-xl rounded-tr-sm p-1.5 shadow-xs space-y-1">
                      <div className="relative rounded-lg overflow-hidden bg-black/90">
                        <video
                          key={`wa-prev-${activeMedia.mp4Url}`}
                          src={buildProxyUrl(activeMedia.mp4Url)}
                          poster={
                            activeMedia.thumbnailUrl
                              ? buildProxyUrl(activeMedia.thumbnailUrl)
                              : undefined
                          }
                          autoPlay
                          loop
                          muted
                          playsInline
                          onLoadedMetadata={(e) => {
                            const d = e.currentTarget.duration;
                            if (Number.isFinite(d) && d > 0) {
                              setMeasuredDuration(Number(d.toFixed(2)));
                            }
                          }}
                          className="max-h-[260px] w-full object-contain"
                        />
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 text-white font-display text-[11px] font-semibold tracking-wide">
                          GIF
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-1 px-1 text-[11px] text-[#4E6159] tabular-nums">
                        <span>18:24</span>
                        <span className="text-[#0284C7] font-bold">✓✓</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Technical Spec Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)] pt-1">
                  <div className="flex items-center gap-3 tabular-nums">
                    <span>
                      {activeMedia.width}×{activeMedia.height}
                    </span>
                    {effectiveDuration !== null && (
                      <span>{effectiveDuration} sn</span>
                    )}
                    <span>
                      {activeMedia.kind === "gif" ? "X GIF (MP4)" : "X Video"}
                    </span>
                  </div>

                  {needsTrimForWaGif ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--amber-soft)] text-[var(--amber)] font-medium">
                      <Scissors className="w-3 h-3" />6 sn&apos;ye otomatik
                      kırpılır
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--wa-soft)] text-[#0E6A37] font-medium">
                      <Check className="w-3 h-3" />
                      WhatsApp GIF uyumlu
                    </span>
                  )}
                </div>
              </div>

              {/* Right: Export & Transfer Actions */}
              <div className="lg:col-span-6 p-4 sm:p-6 flex flex-col justify-between gap-5">
                <div className="space-y-5">
                  {/* Live Conversion Status Banner */}
                  {busyAction && statusMessage && (
                    <div className="rounded-xl border border-[#128C4A]/35 bg-[var(--wa-soft)] px-3.5 py-2.5 flex items-center gap-2.5 text-sm text-[#0C5A2F]">
                      <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#128C4A]" />
                      <span>{statusMessage}</span>
                    </div>
                  )}

                  {/* Option 1: WhatsApp GIF Transfer */}
                  <div className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-display font-semibold text-base text-[var(--ink)]">
                        WhatsApp&apos;ta GIF olarak gönder
                      </h2>
                      <span className="text-xs text-[var(--muted)]">
                        En hızlı yol
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
                      {supportsFileShare
                        ? "Paylaşım menüsünden WhatsApp'ı seç; gönderim ekranında sağ üstteki GIF anahtarı otomatik çıkar."
                        : "WhatsApp, 6 sn altı sessiz MP4'leri doğrudan GIF gibi oynatır. İndirip WhatsApp Web sohbetine sürükle."}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleWhatsAppGifTransfer}
                        disabled={Boolean(busyAction)}
                        className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#128C4A] hover:bg-[#0E733C] disabled:opacity-60 text-white font-display font-semibold text-sm transition-colors cursor-pointer"
                      >
                        {supportsFileShare ? (
                          <Share2 className="w-4 h-4" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                        <span>
                          {supportsFileShare
                            ? needsTrimForWaGif
                              ? "6 sn Kırp ve WhatsApp'ta Paylaş"
                              : "WhatsApp'ta Paylaş"
                            : needsTrimForWaGif
                            ? "6 sn WhatsApp GIF (MP4) İndir"
                            : "WhatsApp GIF (MP4) İndir"}
                        </span>
                      </button>

                      {!supportsFileShare && (
                        <a
                          href="https://web.whatsapp.com"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl border border-[var(--line-strong)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--canvas)] transition-colors"
                        >
                          <span>WhatsApp Web</span>
                          <ExternalLink className="w-3.5 h-3.5 text-[var(--muted)]" />
                        </a>
                      )}
                    </div>
                  </div>

                  <hr className="border-[var(--line)]" />

                  {/* Option 2: Animated WhatsApp Sticker (512x512 WebP <500KB) */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h2 className="font-display font-semibold text-base text-[var(--ink)]">
                        Hareketli WhatsApp Çıkartması
                      </h2>
                      <div className="inline-flex rounded-lg border border-[var(--line)] p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setStickerFit("contain");
                            setStickerResult(null);
                          }}
                          className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                            stickerFit === "contain"
                              ? "bg-[var(--ink)] text-white"
                              : "text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          Sığdır (Şeffaf)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStickerFit("cover");
                            setStickerResult(null);
                          }}
                          className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                            stickerFit === "cover"
                              ? "bg-[var(--ink)] text-white"
                              : "text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          Kare Kırp (1:1)
                        </button>
                      </div>
                    </div>

                    <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
                      Tarayıcı içinde tam <strong>512×512</strong> hareketli{" "}
                      <code>.webp</code> üretir ve WhatsApp&apos;ın{" "}
                      <strong>500 KB</strong> sınırının altına otomatik
                      sıkıştırır.
                    </p>

                    {!stickerResult ? (
                      <button
                        type="button"
                        onClick={() => handleCreateSticker()}
                        disabled={Boolean(busyAction)}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--ink)] bg-[var(--ink)] hover:bg-[#1E312B] disabled:opacity-60 text-white font-display font-semibold text-sm transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4" />
                        <span>512×512 Çıkartma Oluştur (.webp)</span>
                      </button>
                    ) : (
                      <div className="space-y-2.5 rounded-xl border border-[#128C4A]/35 bg-[var(--wa-soft)]/60 p-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#0C5A2F] tabular-nums">
                            Hazır: 512×512 • {formatBytes(stickerResult.sizeBytes)}{" "}
                            / 500 KB
                          </span>
                          <span className="text-[var(--muted)] tabular-nums">
                            {stickerResult.fps} fps
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              handleExportStickerSingle(
                                supportsFileShare ? "share" : "download"
                              )
                            }
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#128C4A] hover:bg-[#0E733C] text-white text-xs sm:text-sm font-semibold cursor-pointer"
                          >
                            {supportsFileShare ? (
                              <Share2 className="w-3.5 h-3.5" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {supportsFileShare
                                ? "Çıkartmayı Paylaş"
                                : ".webp İndir"}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={handleAddStickerToPack}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--ink)] bg-white hover:bg-[var(--canvas)] text-[var(--ink)] text-xs sm:text-sm font-semibold cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Pakete Ekle</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <hr className="border-[var(--line)]" />

                  {/* Option 3 & 4: Real .GIF and Original .MP4 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={handleConvertAndDownloadGif}
                      disabled={Boolean(busyAction)}
                      className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] hover:bg-[var(--canvas)] disabled:opacity-60 text-[var(--ink)] text-sm font-medium transition-colors cursor-pointer"
                    >
                      <Film className="w-4 h-4 text-[var(--muted)]" />
                      <span>
                        {gifResult
                          ? `Gerçek .GIF (${formatBytes(gifResult.sizeBytes)})`
                          : "Gerçek .GIF İndir"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDirectMp4Download}
                      disabled={Boolean(busyAction)}
                      className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] hover:bg-[var(--canvas)] disabled:opacity-60 text-[var(--ink)] text-sm font-medium transition-colors cursor-pointer"
                    >
                      <Download className="w-4 h-4 text-[var(--muted)]" />
                      <span>Orijinal .MP4 İndir</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Sticker Pack Drawer (.wastickers builder) */}
        {(packOpen || packItems.length > 0) && (
          <section
            ref={packSectionRef}
            className="bg-[var(--surface)] border border-[var(--line-strong)] rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-bold text-lg text-[var(--ink)] flex items-center gap-2">
                  <Layers className="w-5 h-5 text-[#128C4A]" />
                  <span>WhatsApp Çıkartma Paketi (.wastickers)</span>
                </h2>
                <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                  Birden fazla X GIF&apos;ini tek pakette topla. İndirdiğin{" "}
                  <code>.wastickers</code> dosyasını mobilde{" "}
                  <strong>Sticker Maker</strong> ile açınca tüm paket tek
                  dokunuşta WhatsApp&apos;a aktarılır.
                </p>
              </div>
              {packItems.length === 0 && (
                <button
                  type="button"
                  onClick={() => setPackOpen(false)}
                  className="text-xs text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  Kapat
                </button>
              )}
            </div>

            {packItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--canvas)] px-4 py-6 text-center text-sm text-[var(--muted)]">
                Henüz pakette çıkartma yok. Yukarıda bir X linki açıp{" "}
                <strong>512×512 Çıkartma Oluştur</strong> →{" "}
                <strong>Pakete Ekle</strong> adımıyla doldurabilirsin.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      Paket adı
                    </span>
                    <input
                      type="text"
                      value={packTitle}
                      onChange={(e) => setPackTitle(e.target.value)}
                      maxLength={40}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--line-strong)] bg-[var(--canvas)] text-sm text-[var(--ink)] focus:outline-none focus:border-[#128C4A]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      Hazırlayan
                    </span>
                    <input
                      type="text"
                      value={packAuthor}
                      onChange={(e) => setPackAuthor(e.target.value)}
                      maxLength={40}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--line-strong)] bg-[var(--canvas)] text-sm text-[var(--ink)] focus:outline-none focus:border-[#128C4A]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
                  {packItems.map((item, i) => (
                    <div
                      key={item.id}
                      className="relative group rounded-xl border border-[var(--line)] checker-bg p-2 flex flex-col items-center gap-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleRemovePackItem(item.id)}
                        aria-label={`Çıkartma ${i + 1} kaldır`}
                        className="absolute top-1 right-1 p-1 rounded-md bg-white/90 text-[var(--muted)] hover:text-red-600 border border-[var(--line)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt={`Paket çıkartması ${i + 1}`}
                        className="w-20 h-20 object-contain"
                      />
                      <span className="text-[11px] text-[var(--muted)] tabular-nums">
                        {formatBytes(item.sizeBytes)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-[var(--muted)]">
                    {packItems.length < 3
                      ? `Şu an ${packItems.length} çıkartma var. WhatsApp paket aktarımı için genelde en az 3 çıkartma önerilir (yine de indirebilirsin).`
                      : `${packItems.length} çıkartma WhatsApp paket sınırına uygun ✓`}
                  </p>
                  <div className="flex items-center gap-2">
                    {supportsFileShare && (
                      <button
                        type="button"
                        onClick={() => handleExportPack("share")}
                        disabled={Boolean(busyAction)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#128C4A] hover:bg-[#0E733C] text-white font-display font-semibold text-sm cursor-pointer"
                      >
                        <Share2 className="w-4 h-4" />
                        <span>Paketi Paylaş</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleExportPack("download")}
                      disabled={Boolean(busyAction)}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-display font-semibold text-sm cursor-pointer ${
                        supportsFileShare
                          ? "border border-[var(--line-strong)] bg-white text-[var(--ink)] hover:bg-[var(--canvas)]"
                          : "bg-[#128C4A] hover:bg-[#0E733C] text-white"
                      }`}
                    >
                      <Download className="w-4 h-4" />
                      <span>.wastickers İndir</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {/* How WhatsApp Export Works — Clean Editorial Tab Rail */}
        <section className="border-t border-[var(--line)] pt-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display font-semibold text-lg text-[var(--ink)]">
              WhatsApp&apos;a aktarım nasıl çalışır?
            </h2>

            <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0.5 text-xs sm:text-sm font-medium">
              <button
                type="button"
                onClick={() => setGuideTab("mobile-gif")}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                  guideTab === "mobile-gif"
                    ? "bg-[var(--ink)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                Telefonda GIF
              </button>
              <button
                type="button"
                onClick={() => setGuideTab("sticker")}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                  guideTab === "sticker"
                    ? "bg-[var(--ink)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                Hareketli Çıkartma
              </button>
              <button
                type="button"
                onClick={() => setGuideTab("desktop")}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                  guideTab === "desktop"
                    ? "bg-[var(--ink)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                Bilgisayar & Web
              </button>
            </div>
          </div>

          <div className="bg-[var(--surface)] border border-[var(--line)] rounded-2xl p-5 sm:p-6">
            {guideTab === "mobile-gif" && (
              <ol className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    1. X&apos;ten bağlantıyı kopyala
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    X uygulamasında GIF&apos;li gönderinin paylaş menüsünden
                    &ldquo;Bağlantıyı kopyala&rdquo;ya bas ve buraya yapıştır.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    2. WhatsApp&apos;ta Paylaş&apos;a dokun
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Telefonun paylaşım ekranı doğrudan açılır. X GIF&apos;leri
                    zaten sessiz MP4 olduğu için 6 sn&apos;den kısaysa dönüşüm
                    beklemezsin.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    3. Sağ üstten GIF&apos;i aç ve gönder
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    WhatsApp gönderim ekranında video 6 sn veya kısaysa sağ üstte{" "}
                    <strong>GIF</strong> anahtarı belirir; işaretleyip yolla.
                  </p>
                </li>
              </ol>
            )}

            {guideTab === "sticker" && (
              <ol className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    1. 512×512 WebP üret
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    WhatsApp hareketli çıkartmaları tam 512×512 piksel ve 500 KB
                    altı ister. GifAk bunu tarayıcıda otomatik sıkıştırır.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    2. Tekli veya paket olarak al
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Tek çıkartmayı <code>.webp</code> indir ya da 3+ GIF
                    toplayıp tek <code>.wastickers</code> paketi oluştur.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    3. WhatsApp&apos;a ekle
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Tarayıcılar güvenlik gereği WhatsApp çıkartma tepsisine
                    doğrudan yazamaz; <code>.wastickers</code> dosyasını Sticker
                    Maker ile açtığında tek dokunuşta WhatsApp&apos;a eklenir.
                  </p>
                </li>
              </ol>
            )}

            {guideTab === "desktop" && (
              <ol className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    1. Ctrl+V ile yapıştır
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Sayfada herhangi bir yerdeyken X linkini yapıştırdığında GIF
                    otomatik yüklenir.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    2. WhatsApp GIF (MP4) indir
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    WhatsApp Web, ham <code>.gif</code> dosyalarını bazen sabit
                    resme çevirir; sessiz <code>.mp4</code> dosyası ise temiz
                    döngüsel GIF olarak gider.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    3. Sohbete sürükle ve bırak
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    İndirdiğin dosyayı WhatsApp Web veya Masaüstü penceresine
                    sürükle; çıkartma istiyorsan <code>.webp</code> dosyasını
                    çıkartma oluşturucuya yükle.
                  </p>
                </li>
              </ol>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--line)] bg-[var(--surface)]/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
          <span>GifAk — X GIF&apos;lerini WhatsApp&apos;a aktarma aracı</span>
          <span>
            FFmpeg WebAssembly ile tarayıcı içi dönüştürme • Kayıt veya hesap
            gerektirmez
          </span>
        </div>
      </footer>
    </div>
  );
}
