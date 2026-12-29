import { redirect } from "next/navigation";

export default async function SearchPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim() : "";
  redirect(query ? `/stores?q=${encodeURIComponent(query)}` : "/stores");
}
