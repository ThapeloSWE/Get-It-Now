import type { Metadata } from "next";
import { StoresPage } from "../../components/customer/StoresPage";

export const metadata: Metadata = {
  title: "Stores | Get It Now",
  description: "Browse active local Get It Now vendors.",
};

export default async function StoresRoute({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q : "";
  return <StoresPage initialSearch={query} />;
}
