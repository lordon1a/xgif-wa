import { NextRequest, NextResponse } from "next/server";
import {
  normalizeAndExtractTweetId,
  resolveTweetMedia,
} from "@/lib/twitter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const input = request.nextUrl.searchParams.get("url") ?? "";
  if (!input.trim()) {
    return NextResponse.json(
      { error: "Bir X (Twitter) gönderi linki veya gönderi numarası gir." },
      { status: 400 }
    );
  }

  const tweetId = await normalizeAndExtractTweetId(input);
  if (!tweetId) {
    return NextResponse.json(
      {
        error:
          "Geçerli bir X/Twitter gönderi bağlantısı bulunamadı. Örnek: https://x.com/kullanici/status/1234567890",
      },
      { status: 400 }
    );
  }

  const resolved = await resolveTweetMedia(tweetId);
  if (!resolved) {
    return NextResponse.json(
      {
        error:
          "Gönderi alınamadı. Hesap gizli, gönderi silinmiş veya geçici olarak erişilemiyor olabilir.",
      },
      { status: 404 }
    );
  }

  if (resolved.media.length === 0) {
    return NextResponse.json(
      {
        error:
          "Bu gönderide GIF veya video bulunamadı. Yalnızca GIF veya video içeren gönderiler aktarılabilir.",
        tweet: resolved,
      },
      { status: 422 }
    );
  }

  return NextResponse.json({ tweet: resolved }, { status: 200 });
}
