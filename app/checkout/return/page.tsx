import { CheckoutReturn } from "../../../components/customer/CheckoutReturn";

export const dynamic = "force-dynamic";

interface CheckoutReturnPageProps {
  searchParams: Promise<{ reference?: string | string[] }>;
}

export default async function CheckoutReturnPage({ searchParams }: CheckoutReturnPageProps) {
  const params = await searchParams;
  const reference = typeof params.reference === "string" ? params.reference : "";
  return <CheckoutReturn reference={reference} />;
}
