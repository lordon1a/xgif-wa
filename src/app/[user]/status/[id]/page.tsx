import GifWorkbench from "@/components/GifWorkbench";

interface StatusRouteProps {
  params: Promise<{ user: string; id: string }>;
}

export default async function UserStatusShortcutPage({
  params,
}: StatusRouteProps) {
  const { user, id } = await params;
  const tweetUrl = `https://x.com/${user}/status/${id}`;
  return <GifWorkbench initialQuery={tweetUrl} />;
}
