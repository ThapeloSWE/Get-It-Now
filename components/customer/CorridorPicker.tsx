"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SOUTH_AFRICAN_LOCAL_MUNICIPALITIES, SOUTH_AFRICAN_PROVINCES, type SouthAfricanProvince } from "../../lib/south-africa";
import { useLocale } from "../LocaleProvider";

interface TownOption {
  name: string;
  province: string;
}

interface Corridor {
  id: string;
  name: string;
}

const janeFurseCorridors = [
  "Jane Furse Plaza",
  "Memorial Hospital",
  "St Mark's College",
  "Madibong",
  "Ga-Moripane",
];

export function CorridorPicker({
  town,
  towns,
  onSelect,
  onTownChange,
}: {
  town: TownOption;
  towns: readonly TownOption[];
  onSelect: (name: string) => void;
  onTownChange: (name: string) => void;
}) {
  const { t } = useLocale();
  const [corridors, setCorridors] = useState<Corridor[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [customTown, setCustomTown] = useState(false);
  const [customTownName, setCustomTownName] = useState("");
  const [provinceName, setProvinceName] = useState(town.province);
  const [municipalityName, setMunicipalityName] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    setCorridors([]);
    setSelected("");
    setCustomTown(false);
    setProvinceName(town.province);
    void fetch(`/api/locations/corridors?town=${encodeURIComponent(town.name)}&province=${encodeURIComponent(town.province)}`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      const payload: unknown = await response.json();
      if (!response.ok || !payload || typeof payload !== "object" || !("corridors" in payload) || !Array.isArray(payload.corridors)) {
        throw new Error(t("corridor.loadError"));
      }
      setCorridors(payload.corridors.filter((item): item is Corridor =>
        typeof item === "object" && item !== null
        && "id" in item && typeof item.id === "string"
        && "name" in item && typeof item.name === "string",
      ));
    }).catch((reason: unknown) => {
      if (reason instanceof Error && reason.name === "AbortError") return;
      setLoadError(t("corridor.loadError"));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [town.name, town.province, t]);

  const fallback = town.name === "Jane Furse" ? janeFurseCorridors : [];
  const availableNames = [...new Set([...fallback, ...corridors.map((corridor) => corridor.name)])];

  async function submitCorridor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const corridorName = String(new FormData(form).get("corridorName") ?? "").trim();
    const townName = customTown ? customTownName.trim() : town.name;
    setSubmitting(true);
    setMessage("");
    setNeedsSignIn(false);
    try {
      const response = await fetch("/api/locations/corridors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ townName, provinceName: customTown ? provinceName : town.province, corridorName }),
      });
      const payload: unknown = await response.json();
      const error = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "";
      if (response.status === 401) {
        setNeedsSignIn(true);
        throw new Error(t("corridor.signInRequired"));
      }
      if (error === "corridor_already_exists") throw new Error(t("corridor.duplicate"));
      if (!response.ok) throw new Error(t("corridor.submitError"));
      form.reset();
      setMessage(t("corridor.submitted"));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t("corridor.submitError"));
    } finally {
      setSubmitting(false);
    }
  }

  return <section className="corridor-picker" aria-label={t("corridor.sectionLabel")}>
    <p className="admin-eyebrow corridor-picker-heading">{t("corridor.sectionLabel")}</p>
    <div className="storefront-filter-badges" aria-label={t("home.filtersLabel")}>
      <button type="button" aria-pressed={!selected} onClick={() => {
        setSelected("");
        onSelect("");
      }}>{t("corridor.all")}</button>
      {availableNames.map((name) => <button type="button" key={name} aria-pressed={selected === name}
        onClick={() => {
          setSelected(name);
          onSelect(name);
        }}>{name}</button>)}
    </div>
    {loading && <p className="corridor-picker-status" role="status">{t("corridor.loading")}</p>}
    <div className="corridor-suggest">
      <div>
        <strong>{t("corridor.suggestTitle")}</strong>
        <span>{t("corridor.suggestDescription").replaceAll("{town}", town.name)}</span>
      </div>
      <button type="button" className="corridor-suggest-toggle" aria-expanded={formOpen}
        onClick={() => {
          setFormOpen((open) => !open);
          setMessage("");
          setNeedsSignIn(false);
        }}>{formOpen ? t("corridor.cancel") : t("corridor.addAction")}</button>
    </div>
    {formOpen && <form className="corridor-suggest-form" onSubmit={(event) => void submitCorridor(event)}>
      <label htmlFor="new-corridor-name">{t("corridor.nameLabel")}</label>
      <input id="new-corridor-name" name="corridorName" minLength={2} maxLength={120} required
        placeholder={t("corridor.namePlaceholder")} />
      <label htmlFor="new-corridor-town">{t("corridor.townLabel")}</label>
      <select id="new-corridor-town" value={customTown ? "__custom__" : town.name} onChange={(event) => {
        if (event.target.value === "__custom__") {
          setCustomTown(true);
          setCustomTownName("");
          return;
        }
        setCustomTown(false);
        const nextTown = towns.find((option) => option.name === event.target.value);
        if (nextTown) onTownChange(nextTown.name);
      }}>
        {towns.map((option) => <option key={option.name} value={option.name}>{option.name}, {option.province}</option>)}
        <option value="__custom__">{t("corridor.otherTown")}</option>
      </select>
      {customTown && <>
        <label htmlFor="new-corridor-custom-town">{t("corridor.customTownLabel")}</label>
        <input id="new-corridor-custom-town" value={customTownName} onChange={(event) => setCustomTownName(event.target.value)}
          minLength={2} maxLength={120} required placeholder={t("corridor.customTownPlaceholder")} />
        <label htmlFor="new-corridor-province">{t("corridor.provinceLabel")}</label>
        <select id="new-corridor-province" value={provinceName} onChange={(event) => setProvinceName(event.target.value)}>
          {SOUTH_AFRICAN_PROVINCES.map((province) => <option key={province} value={province}>{province}</option>)}
        </select>
        <label htmlFor="new-corridor-municipality">Municipality</label>
        <select id="new-corridor-municipality" value={municipalityName} onChange={(event) => setMunicipalityName(event.target.value)}>
          <option value="">Select municipality</option>
          {(SOUTH_AFRICAN_LOCAL_MUNICIPALITIES[provinceName as SouthAfricanProvince] ?? []).map((municipality) =>
            <option key={municipality} value={municipality}>{municipality}</option>)}
        </select>
      </>}
      <button type="submit" disabled={submitting}>{submitting ? t("corridor.submitting") : t("corridor.submitAction")}</button>
      {message && <p role="status">{message}{needsSignIn && <> <Link href="/login?next=%2F">{t("corridor.signInLink")}</Link></>}</p>}
    </form>}
    {loadError && <p role="alert" className="corridor-load-error">{loadError}</p>}
  </section>;
}
