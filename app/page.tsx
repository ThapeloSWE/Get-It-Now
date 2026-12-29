import { MarketplaceHome } from "../components/customer/MarketplaceHome";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function HomePage() {
  return <MarketplaceHome />;
}
