import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

interface OrderStatusEvent {
  id: string;
  to_status: string;
  reason: string | null;
  created_at: string;
}

const statusLabels: Record<string, string> = {
  pending_payment: "Order placed",
  ready_for_dispatch: "Ready for dispatch",
  dispatching: "Finding a driver",
  assigned: "Driver assigned",
  in_progress: "Out for delivery",
  completed: "Delivered",
  cancelled: "Cancelled",
  disputed: "Under review",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default async function TrackingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect(`/login?next=${encodeURIComponent(`/orders/tracking/${id}`)}`);

  const { data: order, error: orderError } = await supabase.from("orders")
    .select("id,status,created_at,completed_at,payment_status,checkout_preferences")
    .eq("id", id)
    .maybeSingle();
  if (orderError) return <main className="portal-shell"><p role="alert">Order tracking is temporarily unavailable.</p></main>;
  if (!order) notFound();

  const [{ data: events, error: eventsError }, { data: finances, error: financesError }, { data: vendorRows, error: vendorsError }] = await Promise.all([
    supabase.from("order_status_events").select("id,to_status,reason,created_at")
      .eq("order_id", id).order("created_at", { ascending: true }),
    supabase.from("order_financials").select("total_paid_minor").eq("order_id", id).maybeSingle(),
    supabase.from("order_vendors").select("vendor_id").eq("order_id", id),
  ]);
  if (eventsError || financesError || vendorsError) {
    return <main className="portal-shell"><p role="alert">Order tracking details are temporarily unavailable.</p></main>;
  }

  const vendorIds = [...new Set((vendorRows ?? []).map((row) => row.vendor_id))];
  const { data: vendors, error: vendorDetailsError } = vendorIds.length
    ? await supabase.from("vendors").select("id,display_name").in("id", vendorIds)
    : { data: [], error: null };
  if (vendorDetailsError) return <main className="portal-shell"><p role="alert">Store details are temporarily unavailable.</p></main>;

  const preference = isRecord(order.checkout_preferences) ? order.checkout_preferences : {};
  const destination = [preference.dropoff_address, preference.dropoff_landmark]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" · ");
  const timeline = [...(events ?? []) as OrderStatusEvent[]];
  if (!timeline.some((event) => event.to_status === order.status)) {
    timeline.push({
      id: `current-${order.id}`,
      to_status: order.status,
      reason: null,
      created_at: order.completed_at ?? order.created_at,
    });
  }

  return <main className="portal-shell order-tracking-page">
    <header className="portal-header"><Link href="/">Get It Now</Link><span>ORDER TRACKING</span></header>
    <div className="portal-grid order-tracking-grid">
      <section className="portal-card order-tracking-summary">
        <p className="admin-eyebrow">ORDER {order.id.slice(0, 8).toUpperCase()}</p>
        <h1>{statusLabels[order.status] ?? "Order update"}</h1>
        <p>Placed {new Date(order.created_at).toLocaleString()}</p>
        <dl>
          <div><dt>Payment status</dt><dd>{order.payment_status.replaceAll("_", " ")}</dd></div>
          <div><dt>Order total</dt><dd>{finances ? `R${(Number(finances.total_paid_minor) / 100).toFixed(2)}` : "Unavailable"}</dd></div>
          <div><dt>Delivery destination</dt><dd>{destination || "Destination details are available at checkout."}</dd></div>
          <div><dt>Recipient</dt><dd>{typeof preference.recipient_name === "string" ? preference.recipient_name : "Buyer"}</dd></div>
        </dl>
        <h2>Stores</h2>
        {vendors?.length
          ? <ul>{vendors.map((vendor) => <li key={vendor.id}>{vendor.display_name}</li>)}</ul>
          : <p className="portal-muted">Store details are unavailable.</p>}
      </section>
      <section className="portal-card order-tracking-timeline">
        <h2>Order progress</h2>
        <ol>
          {timeline.map((event) => <li key={event.id}>
            <span className="order-tracking-dot" aria-hidden="true" />
            <div>
              <strong>{statusLabels[event.to_status] ?? event.to_status.replaceAll("_", " ")}</strong>
              <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time>
              {event.reason && <p>{event.reason}</p>}
            </div>
          </li>)}
        </ol>
        <p className="portal-muted">Driver location and arrival estimates are shown only when verified tracking data is available.</p>
        <Link href="/account?section=orders">View all my orders</Link>
      </section>
    </div>
  </main>;
}
