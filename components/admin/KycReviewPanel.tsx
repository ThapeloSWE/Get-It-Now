"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";

const applicationSchema = z.object({
  id: z.string().uuid(),
  profile_id: z.string().uuid(),
  application_role: z.enum(["vendor", "driver"]),
  phone: z.string(),
  national_id: z.string(),
  district: z.string(),
  business_name: z.string().nullable(),
  category: z.string().nullable(),
  vehicle_class: z.string().nullable(),
  identity_document_type: z.enum(["smart_id", "drivers_licence"]),
  status: z.enum(["pending_review", "approved", "rejected"]),
  created_at: z.string(),
  documents: z.object({
    identityFront: z.string().url(),
    identityBack: z.string().url().nullable(),
    bankProof: z.string().url(),
  }),
});
type KycApplication = z.infer<typeof applicationSchema>;

export function KycReviewPanel() {
  const [applications, setApplications] = useState<KycApplication[]>([]);
  const [towns, setTowns] = useState<Array<{ id: string; name: string; province_code: string; latitude: number | null; longitude: number | null }>>([]);
  const [centres, setCentres] = useState<Array<{ id: string; town_id: string; name: string }>>([]);
  const [error, setError] = useState("");
  const [pendingId, setPendingId] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/kyc", { cache: "no-store" });
      const payload: unknown = await response.json();
      if (!response.ok || !payload || typeof payload !== "object" || !("applications" in payload)) {
        throw new Error("KYC applications could not be loaded.");
      }
      const parsed = z.array(applicationSchema).safeParse(payload.applications);
      if (!parsed.success) throw new Error("KYC applications returned an invalid response.");
      setApplications(parsed.data);
      const locationsResponse = await fetch("/api/admin/locations", { cache: "no-store" });
      if (locationsResponse.ok) {
        const locations = await locationsResponse.json() as {
          towns?: Array<{ id: string; name: string; province_code: string; latitude: number | null; longitude: number | null }>;
          shoppingCentres?: Array<{ id: string; town_id: string; name: string }>;
        };
        setTowns(locations.towns ?? []);
        setCentres(locations.shoppingCentres ?? []);
      }
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "KYC applications could not be loaded.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(application: KycApplication, status: "approved" | "rejected") {
    setPendingId(application.id);
    setError("");
    try {
      const response = await fetch("/api/admin/kyc", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: application.id, status }),
      });
      if (!response.ok) throw new Error("KYC decision could not be saved.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "KYC decision could not be saved.");
    } finally {
      setPendingId("");
    }
  }

  async function reviewLocation(action: "approve_town" | "reject_town" | "approve_centre" | "reject_centre", id: string) {
    setError("");
    try {
      const response = await fetch("/api/admin/locations", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, id }),
      });
      if (!response.ok) throw new Error("Custom location review could not be saved.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Custom location review could not be saved.");
    }
  }

  return <section className="admin-list-card">
    <h2>Pending custom locations</h2>
    {towns.length === 0 && centres.length === 0 && <p className="admin-empty">No pending custom locations.</p>}
    {towns.map((town) => <article className="admin-control-row" key={town.id}>
      <strong>Town / township: {town.name}</strong>
      <span>{town.province_code} · {town.latitude ?? "—"}, {town.longitude ?? "—"}</span>
      <div className="admin-control-actions">
        <button type="button" onClick={() => void reviewLocation("approve_town", town.id)}>Approve location</button>
        <button type="button" onClick={() => void reviewLocation("reject_town", town.id)}>Reject</button>
      </div>
    </article>)}
    {centres.map((centre) => <article className="admin-control-row" key={centre.id}>
      <strong>Shopping centre / landmark: {centre.name}</strong>
      <div className="admin-control-actions">
        <button type="button" onClick={() => void reviewLocation("approve_centre", centre.id)}>Approve centre</button>
        <button type="button" onClick={() => void reviewLocation("reject_centre", centre.id)}>Reject</button>
      </div>
    </article>)}
    <h2>Identity and bank-document review</h2>
    <p>Review required KYC documents before approving vendor activation or driver verification.</p>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {applications.length === 0 && !error && <p className="admin-empty">No KYC applications to review.</p>}
    {applications.map((application) => <article className="admin-control-row" key={application.id}>
      <strong>{application.application_role === "vendor" ? application.business_name : "Driver"} · {application.status}</strong>
      <span>{application.district} · {application.category ?? application.vehicle_class} · {application.phone}</span>
      <span>ID number: {application.national_id} · Account: {application.profile_id}</span>
      <div className="admin-control-actions">
        <a href={application.documents.identityFront} target="_blank" rel="noreferrer">Open {application.identity_document_type === "smart_id" ? "ID front" : "licence"}</a>
        {application.documents.identityBack && <a href={application.documents.identityBack} target="_blank" rel="noreferrer">Open ID back</a>}
        <a href={application.documents.bankProof} target="_blank" rel="noreferrer">Open bank proof</a>
      </div>
      {application.status === "pending_review" && <div className="admin-control-actions">
        <button type="button" disabled={pendingId === application.id} onClick={() => void review(application, "approved")}>Approve KYC</button>
        <button type="button" disabled={pendingId === application.id} onClick={() => void review(application, "rejected")}>Reject</button>
      </div>}
      <small>Submitted {new Date(application.created_at).toLocaleString()}</small>
    </article>)}
  </section>;
}
