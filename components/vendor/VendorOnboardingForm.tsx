"use client";

import { useState } from "react";
import { isValidSouthAfricanId } from "../../lib/sa-id";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import { uploadKycFiles } from "../kycUpload";

const categories = ["kotas", "spaza", "hardware", "pharmacy", "services"] as const;

export function VendorOnboardingForm({
  initialDistrict,
  initialFirstName = "",
  initialLastName = "",
  initialPhone = "",
}: {
  initialDistrict: string | undefined;
  initialFirstName?: string;
  initialLastName?: string;
  initialPhone?: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [identityType, setIdentityType] = useState<"smart_id" | "drivers_licence">("smart_id");
  const [customPlace, setCustomPlace] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      const nationalId = String(form.get("nationalId") ?? "").trim();
      if (!isValidSouthAfricanId(nationalId)) throw new Error("Enter a valid 13-digit South African ID number.");
      const supabase = createSupabaseBrowserClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Sign in again before submitting your application.");
      if (customPlace) {
        const customTown = String(form.get("customTown") ?? "").trim();
        const customCentre = String(form.get("customCentre") ?? "").trim();
        if (customTown) {
          const customResponse = await fetch("/api/vendor/location", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              townName: customTown,
              centreName: customCentre || undefined,
              latitude: String(form.get("customLatitude") ?? "").trim() ? Number(form.get("customLatitude")) : undefined,
              longitude: String(form.get("customLongitude") ?? "").trim() ? Number(form.get("customLongitude")) : undefined,
            }),
          });
          if (!customResponse.ok) throw new Error("Custom location could not be submitted.");
        }
      }
      const position = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000 }));

      const identityFront = form.get("identityFront");
      const identityBack = form.get("identityBack");
      const bankProof = form.get("bankProof");
      if (!(identityFront instanceof File) || !(bankProof instanceof File)
        || (identityType === "smart_id" && !(identityBack instanceof File))) {
        throw new Error("Upload the required identity and bank documents.");
      }
      const documents = await uploadKycFiles(supabase, user.id, "vendor", {
        identityDocumentType: identityType,
        identityFront,
        ...(identityBack instanceof File ? { identityBack } : {}),
        bankProof,
      });
      const response = await fetch("/api/vendor/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          displayName: form.get("displayName"),
          phone: form.get("phone"),
          nationalId,
          category: form.get("category"),
          district: String(form.get("district") ?? "").trim(),
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          ...documents,
          identityDocumentType: identityType,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const code = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "";
        throw new Error(code === "vendor_profile_exists" ? "A vendor profile already exists for this account." : "We could not submit your vendor application.");
      }
      window.location.assign("/vendor");
    } catch (reason) {
      setError(reason instanceof Error && reason.name === "GeolocationPositionError"
        ? "Location access is required to set your store pickup point."
        : reason instanceof Error ? reason.message : "Vendor onboarding failed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <form className="portal-card portal-form" onSubmit={(event) => void submit(event)}>
    <h2>Vendor application</h2>
    <label htmlFor="vendor-first-name">First name</label>
    <input id="vendor-first-name" name="firstName" autoComplete="given-name" defaultValue={initialFirstName} minLength={1} maxLength={60} required />
    <label htmlFor="vendor-last-name">Last name</label>
    <input id="vendor-last-name" name="lastName" autoComplete="family-name" defaultValue={initialLastName} minLength={1} maxLength={60} required />
    <label htmlFor="vendor-phone">Phone number (no SMS verification)</label>
    <input id="vendor-phone" name="phone" type="tel" autoComplete="tel" defaultValue={initialPhone} minLength={10} maxLength={25} required />
    <label htmlFor="vendor-national-id">South African ID number</label>
    <input id="vendor-national-id" name="nationalId" inputMode="numeric" pattern="[0-9]{13}" minLength={13} maxLength={13} required />
    <label htmlFor="vendor-name">Business / store name</label>
    <input id="vendor-name" name="displayName" minLength={2} maxLength={160} required />
    <label htmlFor="vendor-category">Business category</label>
    <select id="vendor-category" name="category" required>
      {categories.map((category) => <option value={category} key={category}>{category.charAt(0).toUpperCase() + category.slice(1)}</option>)}
    </select>
    <label htmlFor="vendor-district">Town / corridor</label>
    <input id="vendor-district" name="district" defaultValue={initialDistrict ?? ""} minLength={2} maxLength={120} required />
    <label><input type="checkbox" checked={customPlace} onChange={(event) => setCustomPlace(event.target.checked)} />
      {" "}+ Add a place not on the list</label>
    {customPlace && <>
      <label htmlFor="custom-town">Custom town / village / township</label>
      <input id="custom-town" name="customTown" minLength={2} maxLength={120} required />
      <label htmlFor="custom-centre">Shopping centre / plaza / landmark</label>
      <input id="custom-centre" name="customCentre" maxLength={160} />
      <label htmlFor="custom-latitude">Optional GPS latitude</label>
      <input id="custom-latitude" name="customLatitude" type="number" min="-90" max="90" step="any" />
      <label htmlFor="custom-longitude">Optional GPS longitude</label>
      <input id="custom-longitude" name="customLongitude" type="number" min="-180" max="180" step="any" />
    </>}
    <p>Allow location access when submitting so couriers can find your pickup point.</p>
    <label htmlFor="vendor-identity-type">Identity document</label>
    <select id="vendor-identity-type" value={identityType} onChange={(event) => setIdentityType(event.target.value as "smart_id" | "drivers_licence")}>
      <option value="smart_id">Smart ID card (front and back)</option>
      <option value="drivers_licence">Driver&apos;s licence</option>
    </select>
    <label htmlFor="vendor-identity-front">{identityType === "smart_id" ? "Smart ID front" : "Driver's licence"}</label>
    <input id="vendor-identity-front" name="identityFront" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
    {identityType === "smart_id" && <>
      <label htmlFor="vendor-identity-back">Smart ID back</label>
      <input id="vendor-identity-back" name="identityBack" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
    </>}
    <label htmlFor="vendor-bank-proof">Proof of bank account (confirmation letter or statement for Nedbank payouts)</label>
    <input id="vendor-bank-proof" name="bankProof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
    {error && <p role="alert" className="portal-error">{error}</p>}
    <button className="portal-primary" disabled={pending}>{pending ? "Submitting securely..." : "Submit for KYC review"}</button>
  </form>;
}
