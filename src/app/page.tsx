import GifWorkbench from "@/components/GifWorkbench";

interface HomeProps {
  searchParams: Promise<{ url?: string }>;
}

export default async function HomePage({ searchParams }: HomeProps) {
  const params = await searchParams;
  const initialQuery = typeof params.url === "string" ? params.url : "";
  return <GifWorkbench initialQuery={initialQuery} />;
}
