export interface TweetMediaItem {
  id: string;
  kind: "gif" | "video" | "photo";
  mediaUrl: string;
  thumbnailUrl: string | null;
  width: number;
  height: number;
  durationSec: number | null;
  fromQuote?: boolean;
}

export interface ResolvedTweet {
  id: string;
  url: string;
  text: string;
  authorName: string;
  authorHandle: string;
  authorAvatar: string | null;
  createdAt: string | null;
  provider: "fxtwitter" | "syndication" | "vxtwitter";
  media: TweetMediaItem[];
}

const TWEET_URL_REGEX =
  /(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com|fixvx\.com|twittpr\.com)\/(?:[^/\s]+\/status|i\/web\/status|i\/status|status)\/(\d{1,25})/i;

const RAW_ID_REGEX = /^\d{1,25}$/;
const TCO_REGEX = /^https?:\/\/t\.co\/[A-Za-z0-9]+/i;

export function extractTweetIdFromText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (RAW_ID_REGEX.test(trimmed)) return trimmed;
  const match = trimmed.match(TWEET_URL_REGEX);
  return match ? match[1] : null;
}

export async function normalizeAndExtractTweetId(
  rawInput: string
): Promise<string | null> {
  const direct = extractTweetIdFromText(rawInput);
  if (direct) return direct;

  const trimmed = rawInput.trim();
  if (TCO_REGEX.test(trimmed)) {
    try {
      const res = await fetch(trimmed, {
        method: "GET",
        redirect: "follow",
        headers: { "User-Agent": "StickAk/1.0 (+https://xgif-wa.vercel.app)" },
        signal: AbortSignal.timeout(7000),
      });
      return extractTweetIdFromText(res.url);
    } catch {
      return null;
    }
  }
  return null;
}

export function isAllowedTwimgUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "video.twimg.com" || host === "pbs.twimg.com";
  } catch {
    return false;
  }
}

interface FxVariant {
  container?: string;
  bitrate?: number;
  url?: string;
  width?: number;
  height?: number;
}

interface FxMediaNode {
  id?: string;
  type?: string;
  url?: string;
  thumbnail_url?: string;
  width?: number;
  height?: number;
  duration?: number;
  format?: string;
  variants?: FxVariant[];
}

interface FxTweetNode {
  id?: string;
  url?: string;
  text?: string;
  created_at?: string;
  author?: {
    name?: string;
    screen_name?: string;
    avatar_url?: string;
  };
  media?: {
    photos?: FxMediaNode[];
    videos?: FxMediaNode[];
    all?: FxMediaNode[];
  };
  quote?: FxTweetNode;
}

function pickBestFxMp4(item: FxMediaNode): string | null {
  const variants = Array.isArray(item.variants) ? item.variants : [];
  const mp4Variants = variants
    .filter(
      (v) =>
        typeof v.url === "string" &&
        isAllowedTwimgUrl(v.url) &&
        (v.container === "mp4" || v.url.includes(".mp4"))
    )
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));

  if (mp4Variants.length > 0 && mp4Variants[0].url) {
    return mp4Variants[0].url;
  }
  if (typeof item.url === "string" && isAllowedTwimgUrl(item.url)) {
    return item.url;
  }
  return null;
}

function extractFxMediaList(
  tweet: FxTweetNode,
  fromQuote = false
): TweetMediaItem[] {
  const pool: FxMediaNode[] = [];
  if (Array.isArray(tweet.media?.all) && tweet.media.all.length > 0) {
    pool.push(...tweet.media.all);
  } else {
    if (Array.isArray(tweet.media?.videos)) pool.push(...tweet.media.videos);
    if (Array.isArray(tweet.media?.photos)) pool.push(...tweet.media.photos);
  }

  const seen = new Set<string>();
  const items: TweetMediaItem[] = [];

  for (let i = 0; i < pool.length; i++) {
    const node = pool[i];
    if (node.type === "photo") {
      if (!node.url || !isAllowedTwimgUrl(node.url) || seen.has(node.url)) {
        continue;
      }
      seen.add(node.url);
      items.push({
        id: node.id || `${tweet.id || "p"}-${fromQuote ? "q-" : ""}${i}`,
        kind: "photo",
        mediaUrl: node.url,
        thumbnailUrl: node.url,
        width: typeof node.width === "number" && node.width > 0 ? node.width : 512,
        height:
          typeof node.height === "number" && node.height > 0 ? node.height : 512,
        durationSec: null,
        fromQuote,
      });
      continue;
    }

    if (node.type === "gif" || node.type === "video") {
      const mp4Url = pickBestFxMp4(node);
      if (!mp4Url || seen.has(mp4Url)) continue;
      seen.add(mp4Url);

      const isGif =
        node.type === "gif" || mp4Url.toLowerCase().includes("/tweet_video/");
      items.push({
        id: node.id || `${tweet.id || "m"}-${fromQuote ? "q-" : ""}${i}`,
        kind: isGif ? "gif" : "video",
        mediaUrl: mp4Url,
        thumbnailUrl:
          node.thumbnail_url && isAllowedTwimgUrl(node.thumbnail_url)
            ? node.thumbnail_url
            : null,
        width:
          typeof node.width === "number" && node.width > 0 ? node.width : 480,
        height:
          typeof node.height === "number" && node.height > 0
            ? node.height
            : 480,
        durationSec:
          typeof node.duration === "number" && node.duration > 0
            ? Number(node.duration.toFixed(2))
            : null,
        fromQuote,
      });
    }
  }

  return items;
}

async function fetchFromFxTwitter(
  tweetId: string
): Promise<ResolvedTweet | null> {
  const res = await fetch(`https://api.fxtwitter.com/status/${tweetId}`, {
    headers: {
      "User-Agent": "StickAk/1.0 (+https://xgif-wa.vercel.app)",
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) return null;
  const data = (await res.json()) as {
    code?: number;
    tweet?: FxTweetNode;
  };
  if (!data?.tweet || data.code !== 200) return null;

  const tweet = data.tweet;
  let media = extractFxMediaList(tweet, false);
  if (media.length === 0 && tweet.quote) {
    media = extractFxMediaList(tweet.quote, true);
  }

  return {
    id: tweet.id || tweetId,
    url: tweet.url || `https://x.com/i/status/${tweetId}`,
    text: tweet.text || "",
    authorName: tweet.author?.name || "X Kullanıcısı",
    authorHandle: tweet.author?.screen_name || "i",
    authorAvatar:
      tweet.author?.avatar_url && isAllowedTwimgUrl(tweet.author.avatar_url)
        ? tweet.author.avatar_url
        : null,
    createdAt: tweet.created_at || null,
    provider: "fxtwitter",
    media,
  };
}

interface SyndicationMedia {
  id_str?: string;
  type?: string;
  media_url_https?: string;
  original_info?: { width?: number; height?: number };
  video_info?: {
    duration_millis?: number;
    variants?: Array<{
      bitrate?: number;
      content_type?: string;
      url?: string;
    }>;
  };
}

interface SyndicationTweet {
  id_str?: string;
  text?: string;
  created_at?: string;
  user?: {
    name?: string;
    screen_name?: string;
    profile_image_url_https?: string;
  };
  mediaDetails?: SyndicationMedia[];
  quoted_tweet?: SyndicationTweet;
}

function computeSyndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, "");
}

function extractSyndicationMedia(
  tweet: SyndicationTweet,
  fromQuote = false
): TweetMediaItem[] {
  const details = Array.isArray(tweet.mediaDetails) ? tweet.mediaDetails : [];
  const items: TweetMediaItem[] = [];

  for (let i = 0; i < details.length; i++) {
    const m = details[i];
    if (m.type === "photo") {
      if (!m.media_url_https || !isAllowedTwimgUrl(m.media_url_https)) continue;
      items.push({
        id: m.id_str || `${tweet.id_str || "sp"}-${fromQuote ? "q-" : ""}${i}`,
        kind: "photo",
        mediaUrl: m.media_url_https,
        thumbnailUrl: m.media_url_https,
        width: m.original_info?.width || 512,
        height: m.original_info?.height || 512,
        durationSec: null,
        fromQuote,
      });
      continue;
    }

    if (m.type !== "animated_gif" && m.type !== "video") continue;
    const variants = (m.video_info?.variants ?? [])
      .filter(
        (v) =>
          v.content_type === "video/mp4" &&
          typeof v.url === "string" &&
          isAllowedTwimgUrl(v.url)
      )
      .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));

    const best = variants[0]?.url;
    if (!best) continue;

    const isGif =
      m.type === "animated_gif" || best.toLowerCase().includes("/tweet_video/");
    items.push({
      id: m.id_str || `${tweet.id_str || "s"}-${fromQuote ? "q-" : ""}${i}`,
      kind: isGif ? "gif" : "video",
      mediaUrl: best,
      thumbnailUrl:
        m.media_url_https && isAllowedTwimgUrl(m.media_url_https)
          ? m.media_url_https
          : null,
      width: m.original_info?.width || 480,
      height: m.original_info?.height || 480,
      durationSec:
        typeof m.video_info?.duration_millis === "number"
          ? Number((m.video_info.duration_millis / 1000).toFixed(2))
          : null,
      fromQuote,
    });
  }
  return items;
}

async function fetchFromSyndication(
  tweetId: string
): Promise<ResolvedTweet | null> {
  const token = computeSyndicationToken(tweetId);
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(
    tweetId
  )}&lang=tr&token=${encodeURIComponent(token)}`;

  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; StickAk/1.0)",
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) return null;
  const tweet = (await res.json()) as SyndicationTweet;
  if (!tweet || !tweet.id_str) return null;

  let media = extractSyndicationMedia(tweet, false);
  if (media.length === 0 && tweet.quoted_tweet) {
    media = extractSyndicationMedia(tweet.quoted_tweet, true);
  }

  return {
    id: tweet.id_str,
    url: `https://x.com/${tweet.user?.screen_name || "i"}/status/${
      tweet.id_str
    }`,
    text: tweet.text || "",
    authorName: tweet.user?.name || "X Kullanıcısı",
    authorHandle: tweet.user?.screen_name || "i",
    authorAvatar:
      tweet.user?.profile_image_url_https &&
      isAllowedTwimgUrl(tweet.user.profile_image_url_https)
        ? tweet.user.profile_image_url_https
        : null,
    createdAt: tweet.created_at || null,
    provider: "syndication",
    media,
  };
}

interface VxResponse {
  tweetID?: string;
  tweetURL?: string;
  text?: string;
  date?: string;
  user_name?: string;
  user_screen_name?: string;
  user_profile_image_url?: string;
  media_extended?: Array<{
    type?: string;
    url?: string;
    thumbnail_url?: string;
    size?: { width?: number; height?: number };
    duration_millis?: number;
  }>;
}

async function fetchFromVxTwitter(
  tweetId: string
): Promise<ResolvedTweet | null> {
  const res = await fetch(
    `https://api.vxtwitter.com/Twitter/status/${tweetId}`,
    {
      headers: {
        "User-Agent": "StickAk/1.0",
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as VxResponse;
  if (!data?.tweetID) return null;

  const media: TweetMediaItem[] = [];
  for (let i = 0; i < (data.media_extended?.length ?? 0); i++) {
    const m = data.media_extended![i];
    if (!m.url || !isAllowedTwimgUrl(m.url)) continue;

    if (m.type === "image") {
      media.push({
        id: `${data.tweetID}-vxp-${i}`,
        kind: "photo",
        mediaUrl: m.url,
        thumbnailUrl: m.url,
        width: m.size?.width || 512,
        height: m.size?.height || 512,
        durationSec: null,
      });
      continue;
    }

    if (m.type !== "gif" && m.type !== "video") continue;
    media.push({
      id: `${data.tweetID}-vx-${i}`,
      kind:
        m.type === "gif" || m.url.toLowerCase().includes("/tweet_video/")
          ? "gif"
          : "video",
      mediaUrl: m.url,
      thumbnailUrl:
        m.thumbnail_url && isAllowedTwimgUrl(m.thumbnail_url)
          ? m.thumbnail_url
          : null,
      width: m.size?.width || 480,
      height: m.size?.height || 480,
      durationSec:
        typeof m.duration_millis === "number"
          ? Number((m.duration_millis / 1000).toFixed(2))
          : null,
    });
  }

  return {
    id: data.tweetID,
    url: data.tweetURL || `https://x.com/i/status/${data.tweetID}`,
    text: data.text || "",
    authorName: data.user_name || "X Kullanıcısı",
    authorHandle: data.user_screen_name || "i",
    authorAvatar:
      data.user_profile_image_url &&
      isAllowedTwimgUrl(data.user_profile_image_url)
        ? data.user_profile_image_url
        : null,
    createdAt: data.date || null,
    provider: "vxtwitter",
    media,
  };
}

export async function resolveTweetMedia(
  tweetId: string
): Promise<ResolvedTweet | null> {
  const attempts: Array<() => Promise<ResolvedTweet | null>> = [
    () => fetchFromFxTwitter(tweetId),
    () => fetchFromSyndication(tweetId),
    () => fetchFromVxTwitter(tweetId),
  ];

  let firstTweetWithoutMedia: ResolvedTweet | null = null;

  for (const run of attempts) {
    try {
      const result = await run();
      if (!result) continue;
      if (result.media.length > 0) return result;
      if (!firstTweetWithoutMedia) firstTweetWithoutMedia = result;
    } catch {
      // Try next provider
    }
  }

  return firstTweetWithoutMedia;
}
