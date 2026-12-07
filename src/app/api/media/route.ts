import { NextRequest, NextResponse } from "next/server";
import { isAllowedTwimgUrl } from "@/lib/twitter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  return cleaned || "x-gif.mp4";
}

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url") ?? "";
  const download = request.nextUrl.searchParams.get("download") === "1";
  const filename = sanitizeFilename(
    request.nextUrl.searchParams.get("filename") ?? "x-gif.mp4"
  );

  if (!rawUrl || !isAllowedTwimgUrl(rawUrl)) {
    return NextResponse.json(
      { error: "Yalnızca X (twimg.com) medya adresleri desteklenir." },
      { status: 400 }
    );
  }

  const upstreamHeaders: Record<string, string> = {
    "User-Agent": "Mozilla/5.0 (compatible; GifAk/1.0)",
  };
  const range = request.headers.get("range");
  if (range && !download) {
    upstreamHeaders["Range"] = range;
  }

  try {
    const upstream = await fetch(rawUrl, {
      headers: upstreamHeaders,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json(
        { error: "Medya dosyası X sunucusundan alınamadı." },
        { status: upstream.status === 404 ? 404 : 502 }
      );
    }

    const headers = new Headers();
    const contentType =
      upstream.headers.get("content-type") || "video/mp4";
    headers.set("Content-Type", contentType);
    headers.set("Cache-Control", "public, max-age=3600");
    headers.set("Accept-Ranges", "bytes");

    const contentLength = upstream.headers.get("content-length");
    if (contentLength) headers.set("Content-Length", contentLength);

    const contentRange = upstream.headers.get("content-range");
    if (contentRange) headers.set("Content-Range", contentRange);

    if (download) {
      headers.set(
        "Content-Disposition",
        `attachment; filename="${filename}"`
      );
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch {
    return NextResponse.json(
      { error: "Medya indirilirken bağlantı zaman aşımına uğradı." },
      { status: 504 }
    );
  }
}
