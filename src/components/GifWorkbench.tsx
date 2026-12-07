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
  MessageCircle,
  Package,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import type { ResolvedTweet, TweetMediaItem } from "@/lib/twitter";
import {
  convertPhotoToWhatsAppSticker,
  convertToGif,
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

type StageView = "wa-chat" | "checker" | "source";
type GuideTab = "wa-web" | "mobile-direct" | "pack";

const DURATION_OPTIONS = [
  { label: "Tam (≤6 sn)", value: 6 },
  { label: "4 sn", value: 4 },
  { label: "2.5 sn", value: 2.5 },
];

const WA_BOT_NUMBER = (process.env.NEXT_PUBLIC_WA_BOT_NUMBER ?? "").replace(
  /[^\d]/g,
  ""
);

function buildProxyUrl(
  mediaUrl: string,
  opts?: { download?: boolean; filename?: string }
): string {
  const params = new URLSearchParams({ url: mediaUrl });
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

  // Sticker customization options (defaults optimized for WhatsApp stickers)
  const [stickerFit, setStickerFit] = useState<StickerFit>("cover");
  const [roundedCorners, setRoundedCorners] = useState(true);
  const [maxDurationSec, setMaxDurationSec] = useState(6);

  // Live preview & generated outputs
  const [stageView, setStageView] = useState<StageView>("wa-chat");
  const [stickerResult, setStickerResult] = useState<StickerResult | null>(null);
  const [stickerPreviewUrl, setStickerPreviewUrl] = useState<string | null>(null);
  const [gifResult, setGifResult] = useState<GifResult | null>(null);

  const [busyAction, setBusyAction] = useState<
    null | "sticker" | "gif" | "pack"
  >(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    kind: "ok" | "info" | "err";
    text: string;
  } | null>(null);

  // Optional pack queue
  const [packItems, setPackItems] = useState<PackStickerItem[]>([]);
  const [packTitle, setPackTitle] = useState("X Sticker Paketim");
  const [packAuthor, setPackAuthor] = useState("GifAk");
  const [packOpen, setPackOpen] = useState(false);

  // Device capabilities
  const [supportsFileShare, setSupportsFileShare] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>("wa-web");
  const [siteHost, setSiteHost] = useState("xgif-wa.vercel.app");

  const blobCacheRef = useRef<Map<string, Blob>>(new Map());
  const buildVersionRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const packSectionRef = useRef<HTMLElement | null>(null);

  const activeMedia: TweetMediaItem | null = useMemo(() => {
    if (!tweet || tweet.media.length === 0) return null;
    return tweet.media[selectedIndex] ?? tweet.media[0];
  }, [tweet, selectedIndex]);

  const showToast = useCallback(
    (kind: "ok" | "info" | "err", text: string) => {
      setToast({ kind, text });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setSiteHost(window.location.host);
    try {
      const probe = new File([new Uint8Array([0])], "sticker.webp", {
        type: "image/webp",
      });
      const can =
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [probe] });
      setSupportsFileShare(can);
      setGuideTab(can ? "mobile-direct" : "wa-web");
    } catch {
      setSupportsFileShare(false);
      setGuideTab("wa-web");
    }
  }, []);

  useEffect(() => {
    return () => {
      if (stickerPreviewUrl) URL.revokeObjectURL(stickerPreviewUrl);
    };
  }, [stickerPreviewUrl]);

  const fetchMediaBlob = useCallback(async (media: TweetMediaItem): Promise<Blob> => {
    const cached = blobCacheRef.current.get(media.mediaUrl);
    if (cached) return cached;

    const res = await fetch(buildProxyUrl(media.mediaUrl));
    if (!res.ok) {
      throw new Error("Medya dosyası X sunucusundan indirilemedi.");
    }
    const blob = await res.blob();
    blobCacheRef.current.set(media.mediaUrl, blob);
    return blob;
  }, []);

  // Automatically generate the 512x512 WhatsApp sticker whenever media or sticker options change
  const generateStickerNow = useCallback(
    async (
      media: TweetMediaItem,
      opts: { fit: StickerFit; rounded: boolean; maxDuration: number }
    ) => {
      const currentVersion = ++buildVersionRef.current;
      setBusyAction("sticker");
      setStatusMessage("X medyası indiriliyor...");
      setStickerResult(null);

      try {
        const rawBlob = await fetchMediaBlob(media);
        if (currentVersion !== buildVersionRef.current) return;

        let result: StickerResult;
        if (media.kind === "photo") {
          setStatusMessage("512×512 sticker hazırlanıyor...");
          result = await convertPhotoToWhatsAppSticker(rawBlob, {
            fit: opts.fit,
            rounded: opts.rounded,
          });
        } else {
          result = await convertToWhatsAppSticker(
            rawBlob,
            {
              fit: opts.fit,
              rounded: opts.rounded,
              maxDurationSec: opts.maxDuration,
              srcWidth: media.width,
              srcHeight: media.height,
            },
            (msg) => {
              if (currentVersion === buildVersionRef.current) {
                setStatusMessage(msg);
              }
            }
          );
        }

        if (currentVersion !== buildVersionRef.current) return;

        const nextUrl = URL.createObjectURL(result.blob);
        setStickerResult(result);
        setStickerPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      } catch (err) {
        if (currentVersion !== buildVersionRef.current) return;
        showToast(
          "err",
          err instanceof Error
            ? err.message
            : "Sticker dönüştürülürken hata oluştu."
        );
      } finally {
        if (currentVersion === buildVersionRef.current) {
          setBusyAction(null);
          setStatusMessage(null);
        }
      }
    },
    [fetchMediaBlob, showToast]
  );

  useEffect(() => {
    if (!activeMedia) return;
    setGifResult(null);
    setStageView("wa-chat");
    generateStickerNow(activeMedia, {
      fit: stickerFit,
      rounded: roundedCorners,
      maxDuration: maxDurationSec,
    });
  }, [
    activeMedia,
    stickerFit,
    roundedCorners,
    maxDurationSec,
    generateStickerNow,
  ]);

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

  const didAutoResolveRef = useRef(false);
  useEffect(() => {
    if (initialQuery && !didAutoResolveRef.current) {
      didAutoResolveRef.current = true;
      resolveUrl(initialQuery);
    }
  }, [initialQuery, resolveUrl]);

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
    if (!tweet) return "x_sticker";
    const handle = tweet.authorHandle.replace(/[^a-zA-Z0-9_]/g, "") || "x";
    return `${handle}_${tweet.id.slice(-6)}_sticker`;
  }, [tweet]);

  const handleDownloadSticker = () => {
    if (!stickerResult) return;
    const filename = `${baseFileSlug}_512.webp`;
    downloadBlob(stickerResult.blob, filename);
    showToast(
      "ok",
      "512×512 sticker (.webp) indirildi. WhatsApp Web'de Emoji → Çıkartmalar → + Oluştur ile direkt gönderip Favorilere ekle."
    );
  };

  const handleShareSticker = async () => {
    if (!stickerResult) return;
    const filename = `${baseFileSlug}_512.webp`;
    const outcome = await shareFileNative(
      stickerResult.blob,
      filename,
      "WhatsApp Sticker (512×512 WebP)"
    );
    if (outcome === "shared") {
      showToast("ok", "Sticker paylaşıldı.");
    } else if (outcome === "unsupported") {
      handleDownloadSticker();
    }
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
        animated: stickerResult.animated,
      },
    ]);
    setPackOpen(true);
    showToast("ok", "Sticker pakete eklendi.");
  };

  const handleRemovePackItem = (id: string) => {
    setPackItems((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleExportPack = async (
    mode: "download" | "share",
    padToThree = false
  ) => {
    if (packItems.length === 0 || busyAction) return;
    setBusyAction("pack");
    setStatusMessage(".wastickers paketi hazırlanıyor...");
    try {
      const packBlob = await buildWaStickersPack(
        packItems,
        packTitle,
        packAuthor,
        padToThree
      );
      const slug =
        packTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/gi, "-")
          .replace(/^-|-$/g, "") || "x-sticker-paketi";
      const filename = `${slug}.wastickers`;

      if (mode === "share" && supportsFileShare) {
        const outcome = await shareFileNative(
          packBlob,
          filename,
          `${packTitle} (.wastickers)`
        );
        if (outcome === "shared") {
          showToast("ok", "Sticker paketi paylaşıldı.");
          return;
        }
        if (outcome === "cancelled") return;
      }

      downloadBlob(packBlob, filename);
      showToast(
        "ok",
        `${filename} indirildi (${formatBytes(packBlob.size)}).`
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

  const handleDownloadGifFallback = async () => {
    if (!activeMedia || activeMedia.kind === "photo" || busyAction) return;
    if (gifResult) {
      downloadBlob(gifResult.blob, `${baseFileSlug}.gif`);
      return;
    }
    setBusyAction("gif");
    setStatusMessage("Gerçek .GIF hazırlanıyor...");
    try {
      const rawBlob = await fetchMediaBlob(activeMedia);
      const res = await convertToGif(
        rawBlob,
        {
          width: 480,
          fps: 15,
          maxDurationSec: maxDurationSec,
        },
        setStatusMessage
      );
      setGifResult(res);
      downloadBlob(res.blob, `${baseFileSlug}.gif`);
      showToast("ok", `.GIF indirildi (${formatBytes(res.sizeBytes)}).`);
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

  const handleDownloadSource = () => {
    if (!activeMedia) return;
    const ext = activeMedia.kind === "photo" ? "jpg" : "mp4";
    const href = buildProxyUrl(activeMedia.mediaUrl, {
      download: true,
      filename: `${baseFileSlug}_kaynak.${ext}`,
    });
    const a = document.createElement("a");
    a.href = href;
    a.download = `${baseFileSlug}_kaynak.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const withinWhatsAppLimit =
    stickerResult !== null &&
    stickerResult.sizeBytes <= stickerResult.limitBytes;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-[var(--line)] bg-[var(--surface)]/90 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#128C4A] flex items-center justify-center text-white font-display font-bold text-sm tracking-tight">
              WA
            </div>
            <span className="font-display font-bold text-lg tracking-tight text-[var(--ink)]">
              GifAk Sticker
            </span>
          </div>

          <div className="flex items-center gap-2">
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
              <span>Paket</span>
              <span className="tabular-nums font-display font-semibold px-1.5 py-0.5 rounded bg-white/80 text-xs text-[var(--ink)]">
                {packItems.length}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        {/* Hero + URL Input Rail */}
        <section className="space-y-5">
          <div className="max-w-2xl space-y-2.5">
            <h1 className="font-display font-bold text-3xl sm:text-5xl tracking-tight leading-[1.08] text-[var(--ink)]">
              X&apos;teki GIF&apos;i al, WhatsApp sticker&apos;a çevir.
            </h1>
            <p className="text-base sm:text-lg text-[var(--muted)] leading-relaxed">
              X gönderi bağlantısını yapıştır; otomatik olarak{" "}
              <strong className="text-[var(--ink)] font-semibold">
                512×512
              </strong>{" "}
              ve{" "}
              <strong className="text-[var(--ink)] font-semibold">
                500 KB altı
              </strong>{" "}
              hareketli WhatsApp sticker&apos;ı (.webp) üretilsin. Başka
              uygulama kurmadan WhatsApp Web&apos;den direkt ekle.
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
                  <span>Sticker Yap</span>
                )}
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[var(--muted)]">
            <p>
              Kısayol: X linkinde{" "}
              <code className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)]">
                x.com
              </code>{" "}
              yerine{" "}
              <code className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] text-[#0E6A37]">
                {siteHost}
              </code>{" "}
              yazarsan sticker otomatik hazırlanır.
            </p>
            <p className="hidden sm:block">
              GIF, kısa video ve fotoğraf destekler • Cihazında dönüştürülür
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

        {/* Sticker Workbench */}
        {tweet && activeMedia && (
          <section className="bg-[var(--surface)] border border-[var(--line-strong)] rounded-2xl overflow-hidden">
            {/* Tweet Header */}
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
                        {m.kind === "gif"
                          ? "GIF"
                          : m.kind === "photo"
                          ? "Foto"
                          : "Video"}{" "}
                        {idx + 1}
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

            {/* Split Stage: Live WhatsApp Sticker Preview + Controls & Export */}
            <div className="grid grid-cols-1 lg:grid-cols-12">
              {/* Left: Live Sticker Preview inside WhatsApp Chat */}
              <div className="lg:col-span-6 p-4 sm:p-6 border-b lg:border-b-0 lg:border-r border-[var(--line)] flex flex-col gap-4 bg-[#FAFCFB]">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setStageView("wa-chat")}
                      className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        stageView === "wa-chat"
                          ? "bg-[#128C4A] text-white"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      WhatsApp Sohbet
                    </button>
                    <button
                      type="button"
                      onClick={() => setStageView("checker")}
                      className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        stageView === "checker"
                          ? "bg-[#128C4A] text-white"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Şeffaf Izgara
                    </button>
                    <button
                      type="button"
                      onClick={() => setStageView("source")}
                      className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        stageView === "source"
                          ? "bg-[var(--ink)] text-white"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Kaynak
                    </button>
                  </div>

                  {stickerResult && (
                    <span
                      className={`text-xs font-semibold tabular-nums px-2 py-1 rounded-md ${
                        withinWhatsAppLimit
                          ? "bg-[var(--wa-soft)] text-[#0E6A37]"
                          : "bg-[var(--amber-soft)] text-[var(--amber)]"
                      }`}
                    >
                      {formatBytes(stickerResult.sizeBytes)} /{" "}
                      {stickerResult.animated ? "500 KB" : "100 KB"}
                    </span>
                  )}
                </div>

                {/* Stage Canvas */}
                {stageView === "source" ? (
                  <div className="rounded-xl overflow-hidden bg-[#0F1A17] border border-[var(--line)] flex items-center justify-center min-h-[310px] max-h-[420px]">
                    {activeMedia.kind === "photo" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={buildProxyUrl(activeMedia.mediaUrl)}
                        alt="Kaynak fotoğraf"
                        className="max-h-[390px] w-full object-contain"
                      />
                    ) : (
                      <video
                        key={activeMedia.mediaUrl}
                        src={buildProxyUrl(activeMedia.mediaUrl)}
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
                        className="max-h-[390px] w-full object-contain"
                      />
                    )}
                  </div>
                ) : (
                  <div
                    className={`rounded-xl border border-[var(--line)] min-h-[320px] p-5 flex flex-col justify-between gap-4 relative overflow-hidden ${
                      stageView === "checker" ? "checker-bg" : "wa-stage-bg"
                    }`}
                  >
                    {stageView === "wa-chat" && (
                      <div className="self-start max-w-[82%] bg-white rounded-xl rounded-tl-sm px-3 py-2 text-xs text-[var(--ink)] shadow-xs">
                        Bunu sticker yapsana efsane olur 😄
                      </div>
                    )}

                    <div
                      className={`flex flex-col ${
                        stageView === "wa-chat"
                          ? "self-end items-end"
                          : "self-center items-center my-auto"
                      } gap-1.5`}
                    >
                      {stickerPreviewUrl && stickerResult ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={stickerPreviewUrl}
                            alt="512x512 WhatsApp sticker önizlemesi"
                            className="w-48 h-48 sm:w-56 sm:h-56 object-contain drop-shadow-sm"
                          />
                          {stageView === "wa-chat" && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/45 text-white text-[11px] tabular-nums">
                              <span>18:24</span>
                              <span className="text-[#7DD3FC] font-bold">
                                ✓✓
                              </span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="w-48 h-48 sm:w-56 sm:h-56 rounded-2xl border-2 border-dashed border-[#0F1A17]/25 bg-white/75 backdrop-blur-xs flex flex-col items-center justify-center gap-2.5 px-4 text-center">
                          <Loader2 className="w-6 h-6 animate-spin text-[#128C4A]" />
                          <span className="text-xs font-medium text-[var(--ink)]">
                            {statusMessage || "512×512 sticker hazırlanıyor..."}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Spec Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                  <div className="flex items-center gap-3 tabular-nums">
                    <span>512×512 WebP</span>
                    {stickerResult?.fps && <span>{stickerResult.fps} fps</span>}
                    <span>
                      {stickerResult?.animated
                        ? "Hareketli Sticker"
                        : activeMedia.kind === "photo"
                        ? "Sabit Sticker"
                        : "Hazırlanıyor"}
                    </span>
                  </div>

                  {stickerResult && (
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        withinWhatsAppLimit
                          ? "text-[#0E6A37]"
                          : "text-[var(--amber)]"
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      {withinWhatsAppLimit
                        ? "WhatsApp sınırına uygun"
                        : "Süre kısaltılarak küçültülebilir"}
                    </span>
                  )}
                </div>
              </div>

              {/* Right: Sticker Settings & Zero-App Export Actions */}
              <div className="lg:col-span-6 p-4 sm:p-6 flex flex-col justify-between gap-5">
                <div className="space-y-5">
                  {/* Sticker Tuning Controls */}
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display font-semibold text-base text-[var(--ink)]">
                        Sticker Ayarları
                      </h2>
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() =>
                          generateStickerNow(activeMedia, {
                            fit: stickerFit,
                            rounded: roundedCorners,
                            maxDuration: maxDurationSec,
                          })
                        }
                        className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--ink)] disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Yenile</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <span className="text-xs font-medium text-[var(--muted)]">
                          Kadraj
                        </span>
                        <div className="grid grid-cols-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] p-0.5 text-xs font-medium">
                          <button
                            type="button"
                            disabled={busyAction === "sticker"}
                            onClick={() => setStickerFit("cover")}
                            className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                              stickerFit === "cover"
                                ? "bg-[var(--ink)] text-white"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            1:1 Kare Kırp
                          </button>
                          <button
                            type="button"
                            disabled={busyAction === "sticker"}
                            onClick={() => setStickerFit("contain")}
                            className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                              stickerFit === "contain"
                                ? "bg-[var(--ink)] text-white"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            Sığdır (Şeffaf)
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-xs font-medium text-[var(--muted)]">
                          Köşeler
                        </span>
                        <div className="grid grid-cols-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] p-0.5 text-xs font-medium">
                          <button
                            type="button"
                            disabled={busyAction === "sticker"}
                            onClick={() => setRoundedCorners(true)}
                            className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                              roundedCorners
                                ? "bg-[var(--ink)] text-white"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            Yuvarlatılmış
                          </button>
                          <button
                            type="button"
                            disabled={busyAction === "sticker"}
                            onClick={() => setRoundedCorners(false)}
                            className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                              !roundedCorners
                                ? "bg-[var(--ink)] text-white"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            Köşeli
                          </button>
                        </div>
                      </div>
                    </div>

                    {activeMedia.kind !== "photo" && (
                      <div className="space-y-1.5">
                        <span className="text-xs font-medium text-[var(--muted)]">
                          Maksimum süre (daha kısa = daha net sticker)
                        </span>
                        <div className="grid grid-cols-3 rounded-lg border border-[var(--line)] bg-[var(--canvas)] p-0.5 text-xs font-medium">
                          {DURATION_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={busyAction === "sticker"}
                              onClick={() => setMaxDurationSec(opt.value)}
                              className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                                maxDurationSec === opt.value
                                  ? "bg-[var(--ink)] text-white"
                                  : "text-[var(--muted)] hover:text-[var(--ink)]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <hr className="border-[var(--line)]" />

                  {/* Primary Sticker Export Actions */}
                  <div className="space-y-3">
                    <h2 className="font-display font-semibold text-base text-[var(--ink)]">
                      WhatsApp&apos;a Aktar (Ek Uygulamasız)
                    </h2>

                    {busyAction === "sticker" && statusMessage && (
                      <div className="rounded-xl border border-[#128C4A]/35 bg-[var(--wa-soft)] px-3.5 py-2.5 flex items-center gap-2.5 text-sm text-[#0C5A2F]">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#128C4A]" />
                        <span>{statusMessage}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={
                          supportsFileShare
                            ? handleShareSticker
                            : handleDownloadSticker
                        }
                        disabled={!stickerResult || Boolean(busyAction)}
                        className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#128C4A] hover:bg-[#0E733C] disabled:opacity-50 text-white font-display font-semibold text-sm transition-colors cursor-pointer"
                      >
                        {supportsFileShare ? (
                          <Share2 className="w-4 h-4" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                        <span>
                          {supportsFileShare
                            ? "Sticker'ı Paylaş (.webp)"
                            : "Sticker İndir (512×512 .webp)"}
                        </span>
                      </button>

                      {supportsFileShare ? (
                        <button
                          type="button"
                          onClick={handleDownloadSticker}
                          disabled={!stickerResult || Boolean(busyAction)}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl border border-[var(--line-strong)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--canvas)] disabled:opacity-50 cursor-pointer"
                        >
                          <Download className="w-4 h-4 text-[var(--muted)]" />
                          <span>İndir</span>
                        </button>
                      ) : (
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

                    {WA_BOT_NUMBER && (
                      <a
                        href={`https://wa.me/${WA_BOT_NUMBER}?text=${encodeURIComponent(
                          tweet.url
                        )}`}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--wa-soft)] border border-[#128C4A]/40 text-[#0C5A2F] font-display font-semibold text-sm hover:bg-[#D5F0E0] transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>WhatsApp Botundan Direkt Sticker Al</span>
                      </a>
                    )}

                    <div className="rounded-xl bg-[var(--canvas)] border border-[var(--line)] p-3 text-xs text-[var(--muted)] leading-relaxed">
                      <strong className="text-[var(--ink)]">
                        Ek uygulama olmadan en hızlı yol:
                      </strong>{" "}
                      <code>.webp</code> dosyasını indir →{" "}
                      <strong>WhatsApp Web</strong>&apos;de sohbet aç → Emoji →{" "}
                      <strong>Çıkartmalar → + Oluştur</strong> → dosyayı seçip
                      gönder → sağ tık <strong>Favorilere ekle</strong>.
                      Telefonundaki WhatsApp&apos;a otomatik senkronize olur.
                    </div>
                  </div>
                </div>

                {/* Secondary Row: Add to Pack + Fallback GIF/MP4 */}
                <div className="pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleAddStickerToPack}
                    disabled={!stickerResult || Boolean(busyAction)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--ink)] bg-white hover:bg-[var(--canvas)] disabled:opacity-50 text-xs font-semibold text-[var(--ink)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Pakete Ekle ({packItems.length})</span>
                  </button>

                  <div className="flex items-center gap-2">
                    {activeMedia.kind !== "photo" && (
                      <button
                        type="button"
                        onClick={handleDownloadGifFallback}
                        disabled={Boolean(busyAction)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--line)] text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] hover:border-[var(--line-strong)] cursor-pointer"
                      >
                        <Film className="w-3.5 h-3.5" />
                        <span>.GIF</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDownloadSource}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--line)] text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] hover:border-[var(--line-strong)] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {activeMedia.kind === "photo" ? "Kaynak JPG" : "Kaynak MP4"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Optional Sticker Pack Builder (.wastickers) */}
        {(packOpen || packItems.length > 0) && (
          <section
            ref={packSectionRef}
            className="bg-[var(--surface)] border border-[var(--line-strong)] rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-bold text-lg text-[var(--ink)] flex items-center gap-2">
                  <Layers className="w-5 h-5 text-[#128C4A]" />
                  <span>Toplu Sticker Paketi (.wastickers)</span>
                </h2>
                <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                  İstersen birden fazla sticker&apos;ı tek{" "}
                  <code>.wastickers</code> paketinde biriktirip toplu dışa
                  aktarabilirsin.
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
                Henüz pakette sticker yok. Yukarıdan bir X linki açıp{" "}
                <strong>Pakete Ekle</strong> düğmesiyle buraya ekleyebilirsin.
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
                      className="relative rounded-xl border border-[var(--line)] checker-bg p-2 flex flex-col items-center gap-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleRemovePackItem(item.id)}
                        aria-label={`Sticker ${i + 1} kaldır`}
                        className="absolute top-1 right-1 p-1 rounded-md bg-white/90 text-[var(--muted)] hover:text-red-600 border border-[var(--line)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt={`Paket sticker ${i + 1}`}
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
                      ? `WhatsApp paketleri en az 3 sticker ister — tek/iki sticker için "3'e Tamamla" ile hazır indirebilirsin.`
                      : `${packItems.length} sticker hazır ✓`}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {packItems.length < 3 && (
                      <button
                        type="button"
                        onClick={() =>
                          handleExportPack(
                            supportsFileShare ? "share" : "download",
                            true
                          )
                        }
                        disabled={Boolean(busyAction)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#128C4A] bg-[var(--wa-soft)] text-[#0E6A37] font-display font-semibold text-xs sm:text-sm cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>3&apos;e Tamamla &amp; İndir (.wastickers)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleExportPack(
                          supportsFileShare ? "share" : "download",
                          false
                        )
                      }
                      disabled={Boolean(busyAction)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#128C4A] hover:bg-[#0E733C] text-white font-display font-semibold text-xs sm:text-sm cursor-pointer"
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

        {/* Zero-App Sticker Guide */}
        <section className="border-t border-[var(--line)] pt-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display font-semibold text-lg text-[var(--ink)]">
              Başka uygulama kurmadan WhatsApp&apos;a nasıl eklenir?
            </h2>

            <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0.5 text-xs sm:text-sm font-medium">
              <button
                type="button"
                onClick={() => setGuideTab("wa-web")}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                  guideTab === "wa-web"
                    ? "bg-[var(--ink)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                WhatsApp Web (Ek Uygulamasız)
              </button>
              <button
                type="button"
                onClick={() => setGuideTab("mobile-direct")}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                  guideTab === "mobile-direct"
                    ? "bg-[var(--ink)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                Telefon (iOS / Android)
              </button>
              <button
                type="button"
                onClick={() => setGuideTab("pack")}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                  guideTab === "pack"
                    ? "bg-[var(--ink)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                Toplu Paket
              </button>
            </div>
          </div>

          <div className="bg-[var(--surface)] border border-[var(--line)] rounded-2xl p-5 sm:p-6">
            {guideTab === "wa-web" && (
              <ol className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    1. 512×512 .webp indir
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    X linkini yapıştırdığın anda sticker WhatsApp&apos;ın tam
                    512×512 ve 500 KB altı formatında hazırlanır.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    2. WhatsApp Web&apos;de + Oluştur
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    WhatsApp Web&apos;de kendi sohbetini aç, Emoji →{" "}
                    <strong>Çıkartmalar → + Oluştur</strong> yolundan indirdiğin{" "}
                    <code>.webp</code> dosyasını seç ve gönder.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    3. Favorilere ekle, telefonda kullan
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Gönderdiğin sticker&apos;a sağ tıkla →{" "}
                    <strong>Favorilere ekle</strong>. Telefonundaki WhatsApp
                    sticker favorilerine anında düşer — sıfır ek uygulama.
                  </p>
                </li>
              </ol>
            )}

            {guideTab === "mobile-direct" && (
              <div className="space-y-3 text-sm text-[var(--muted)] leading-relaxed">
                <p>
                  <strong className="text-[var(--ink)]">
                    Tarayıcı sınırı hakkında net bilgi:
                  </strong>{" "}
                  Android ve iOS tarayıcıları, güvenlik nedeniyle WhatsApp
                  uygulamasının sticker tepsisine doğrudan dosya yazamaz. Ek
                  uygulama kurmadan mobilde sticker almak için iki gerçek yol
                  vardır:
                </p>
                <ol className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <li className="rounded-xl bg-[var(--canvas)] border border-[var(--line)] p-3.5 space-y-1">
                    <div className="font-display font-semibold text-[var(--ink)]">
                      Yol 1: WhatsApp Web üzerinden Favorilere ekle
                    </div>
                    <p>
                      Bilgisayarda WhatsApp Web&apos;in yerleşik{" "}
                      <strong>Çıkartmalar → + Oluştur</strong> aracına{" "}
                      <code>.webp</code> dosyasını yükleyip favorile; telefon
                      WhatsApp&apos;ına otomatik senkronize olur.
                    </p>
                  </li>
                  <li className="rounded-xl bg-[var(--canvas)] border border-[var(--line)] p-3.5 space-y-1">
                    <div className="font-display font-semibold text-[var(--ink)]">
                      Yol 2: WhatsApp Botu (tam otomatik)
                    </div>
                    <p>
                      Mobilde tek dokunuşla doğrudan sohbete hareketli sticker
                      düşürmek için WhatsApp Cloud API botu bağlanabilir; bot
                      sticker&apos;ı direkt sohbetine gönderir, sen yalnızca{" "}
                      <strong>Favorilere ekle</strong> dersin.
                    </p>
                  </li>
                </ol>
              </div>
            )}

            {guideTab === "pack" && (
              <ol className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    1. Birden fazla GIF topla
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Her X linkinden sonra <strong>Pakete Ekle</strong> diyerek
                    3–30 arası hareketli sticker biriktir.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    2. Paket adını yaz ve indir
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Otomatik 96×96 kapak simgesi (<code>tray.png</code>) ile
                    gerçek <code>.wastickers</code> arşivi oluşur.
                  </p>
                </li>
                <li className="space-y-1">
                  <div className="font-display font-semibold text-[var(--ink)]">
                    3. Tek dosya ile yedekle veya paylaş
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    Arkadaşlarına tek <code>.wastickers</code> dosyası
                    gönderebilir ya da uzantıyı <code>.zip</code> yapıp tüm
                    512×512 WebP&apos;leri çıkarabilirsin.
                  </p>
                </li>
              </ol>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--line)] bg-[var(--surface)]/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
          <span>GifAk Sticker — X GIF&apos;lerini WhatsApp sticker&apos;a çevir</span>
          <span>
            512×512 WebP • &lt;500 KB otomatik sıkıştırma • Tarayıcı içi FFmpeg
          </span>
        </div>
      </footer>
    </div>
  );
}
