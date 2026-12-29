import { redirect } from "next/navigation";

export default function DealsPage() {
  redirect("/stores?deals=1");
}
