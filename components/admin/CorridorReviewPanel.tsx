"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "../LocaleProvider";

interface PendingCorridor {
  id: string;
  name: string;
  town: { name: string; province_code: string } | null;
}

export function CorridorReviewPanel() {
  const { t } = useLocale();
  const [corridors, setCorridors] = useState<PendingCorridor[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/admin/locations", { cache: "no-store" });
      const payload: unknown = await response.json();
      if (!response.ok || !payload || typeof payload !== "object" || !("corridors" in payload)
        || !Array.isArray(payload.corridors)) {
        throw new Error(t("corridor.adminLoadError"));
      }
      const rows = payload.corridors.filter((row): row is PendingCorridor =>
        typeof row === "object" && row !== null
        && "id" in row && typeof row.id === "string"
        && "name" in row && typeof row.name === "string"
        && "town" in row
        && (row.town === null || (typeof row.town === "object" && row.town !== null
          && "name" in row.town && typeof row.town.name === "string"
          && "province_code" in row.town && typeof row.town.province_code === "string")),
      );
      setCorridors(rows);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("corridor.adminLoadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function review(id: string, approved: boolean) {
    setBusyId(id);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/locations", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: approved ? "approve_corridor" : "reject_corridor", id }),
      });
      const payload: unknown = await response.json();
      const responseError = payload && typeof payload === "object" && "error" in payload
        && typeof payload.error === "string" ? payload.error : "";
      if (!response.ok) throw new Error(responseError || t("corridor.adminReviewError"));
      setMessage(approved ? t("corridor.adminApproved") : t("corridor.adminRejected"));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("corridor.adminReviewError"));
    } finally {
      setBusyId("");
    }
  }

  return <section className="admin-list-card corridor-review-card">
    <h2>{t("corridor.adminTitle")}</h2>
    <p className="admin-footnote">{t("corridor.adminDescription")}</p>
    {message && <p className="admin-notice" role="status">{message}</p>}
    {error && <p className="admin-alert" role="alert">{error}</p>}
    {loading
      ? <p className="admin-loading" role="status">{t("corridor.adminLoading")}</p>
      : corridors.length === 0
        ? <p className="admin-empty">{t("corridor.adminEmpty")}</p>
        : corridors.map((corridor) => <article className="admin-control-row" key={corridor.id}>
          <div>
            <strong>{corridor.name}</strong>
            <p className="admin-empty">{corridor.town?.name ?? t("corridor.unknownTown")}
              {corridor.town?.province_code ? ` · ${corridor.town.province_code}` : ""}</p>
          </div>
          <div className="admin-control-actions">
            <button type="button" className="admin-primary-button" disabled={busyId !== ""}
              onClick={() => void review(corridor.id, true)}>{t("corridor.approve")}</button>
            <button type="button" className="admin-secondary-button" disabled={busyId !== ""}
              onClick={() => void review(corridor.id, false)}>{t("corridor.reject")}</button>
          </div>
        </article>)}
  </section>;
}
