"use client";

import { useState } from "react";
import { isValidSouthAfricanId } from "../../lib/sa-id";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import { uploadKycFiles } from "../kycUpload";

export function DriverOnboardingForm({
  initialFirstName = "",
  initialLastName = "",
  initialPhone = "",
}: {
  initialFirstName?: string;
  initialLastName?: string;
  initialPhone?: string;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [identityType, setIdentityType] = useState<"smart_id" | "drivers_licence">("smart_id");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const nationalId = String(form.get("nationalId") ?? "").trim();
      if (!isValidSouthAfricanId(nationalId)) throw new Error("Enter a valid 13-digit South African ID number.");
      const supabase = createSupabaseBrowserClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Sign in again before submitting your application.");

      const identityFront = form.get("identityFront");
      const identityBack = form.get("identityBack");
      const bankProof = form.get("bankProof");
      if (!(identityFront instanceof File) || !(bankProof instanceof File)
        || (identityType === "smart_id" && !(identityBack instanceof File))) {
        throw new Error("Upload the required identity and bank documents.");
      }
      const documents = await uploadKycFiles(supabase, user.id, "driver", {
        identityDocumentType: identityType,
        identityFront,
        ...(identityBack instanceof File ? { identityBack } : {}),
        bankProof,
      });
      const response = await fetch("/api/driver/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          phone: form.get("phone"),
          nationalId,
          district: form.get("district"),
          vehicleClass: form.get("vehicleClass"),
          ...documents,
          identityDocumentType: identityType,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const code = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "";
        throw new Error(code === "profile_exists" ? "A driver profile already exists for this account." : "Driver application could not be submitted.");
      }
      setMessage("Application submitted for review. Your profile remains pending until verification is complete.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Driver application failed.");
    } finally {
      setPending(false);
    }
  }

  return <form className="portal-card portal-form" onSubmit={(event) => void submit(event)}>
    <h2>Driver application</h2>
    <label htmlFor="driver-first-name">First name</label>
    <input id="driver-first-name" name="firstName" autoComplete="given-name" defaultValue={initialFirstName} minLength={1} maxLength={60} required />
    <label htmlFor="driver-last-name">Last name</label>
    <input id="driver-last-name" name="lastName" autoComplete="family-name" defaultValue={initialLastName} minLength={1} maxLength={60} required />
    <label htmlFor="driver-phone">Phone number (no SMS verification)</label>
    <input id="driver-phone" name="phone" type="tel" autoComplete="tel" defaultValue={initialPhone} minLength={10} maxLength={25} required />
    <label htmlFor="driver-national-id">South African ID number</label>
    <input id="driver-national-id" name="nationalId" inputMode="numeric" pattern="[0-9]{13}" minLength={13} maxLength={13} required />
    <label htmlFor="driver-district">Town / corridor</label>
    <input id="driver-district" name="district" autoComplete="address-level2" minLength={2} maxLength={120} required />
    <label htmlFor="vehicle-class">Vehicle class</label>
    <select id="vehicle-class" name="vehicleClass" required>
      <option value="bicycle">Bicycle</option>
      <option value="motorbike">Motorbike</option>
      <option value="car">Car</option>
      <option value="bakkie">Bakkie</option>
      <option value="truck">Truck</option>
    </select>
    <label htmlFor="driver-identity-type">Identity document</label>
    <select id="driver-identity-type" value={identityType} onChange={(event) => setIdentityType(event.target.value as "smart_id" | "drivers_licence")}>
      <option value="smart_id">Smart ID card (front and back)</option>
      <option value="drivers_licence">Driver&apos;s licence</option>
    </select>
    <label htmlFor="driver-identity-front">{identityType === "smart_id" ? "Smart ID front" : "Driver's licence"}</label>
    <input id="driver-identity-front" name="identityFront" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
    {identityType === "smart_id" && <>
      <label htmlFor="driver-identity-back">Smart ID back</label>
      <input id="driver-identity-back" name="identityBack" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
    </>}
    <label htmlFor="driver-bank-proof">Proof of bank account (confirmation letter or statement for Nedbank payouts)</label>
    <input id="driver-bank-proof" name="bankProof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
    <button className="portal-primary" disabled={pending}>{pending ? "Submitting securely..." : "Submit for KYC review"}</button>
    {message && <p role={message.startsWith("Application submitted") ? "status" : "alert"}>{message}</p>}
  </form>;
}
