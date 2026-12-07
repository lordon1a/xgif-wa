import GifWorkbench from "@/components/GifWorkbench";

interface DirectStatusRouteProps {
  params: Promise<{ id: string }>;
}

export default async function DirectStatusShortcutPage({
  params,
}: DirectStatusRouteProps) {
  const { id } = await params;
  const tweetUrl = `https://x.com/i/status/${id}`;
  return <GifWorkbench initialQuery={tweetUrl} />;
}
