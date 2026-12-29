"use client";

import { useEffect, useState } from "react";

interface Props {
  threadId: string;
  onClose: () => void;
}

export function OrderVoiceCallModal({ threadId, onClose }: Props) {
  const [notice, setNotice] = useState("Loading voice-call privacy notice…");
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch("/api/chat/ice-servers", { cache: "no-store" })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!active) return;
        if (!response.ok) {
          setError(payload && typeof payload === "object" && "error" in payload
            ? String(payload.error)
            : "In-app voice calls are unavailable.");
          return;
        }
        if (payload && typeof payload === "object" && "popiaNotice" in payload
          && typeof payload.popiaNotice === "string") setNotice(payload.popiaNotice);
        setEnabled(true);
      })
      .catch(() => setError("In-app voice calls are unavailable."));
    return () => { active = false; };
  }, []);

  async function logCall(status: "initiated" | "failed") {
    setError("");
    try {
      const response = await fetch("/api/chat/calls", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId, callMode: "webrtc_in_app", status }),
      });
      if (!response.ok) throw new Error("Call event could not be recorded.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Call event could not be recorded.");
    }
  }

  return <div className="order-chat-backdrop" role="dialog" aria-modal="true" aria-labelledby="voice-call-title">
    <section className="order-chat-drawer" style={{ maxWidth: 440 }}>
      <header className="order-chat-header">
        <div><p className="admin-eyebrow">PHASE 2 VOICE</p><h2 id="voice-call-title">In-app voice call</h2></div>
        <button type="button" aria-label="Close voice call" onClick={onClose}>×</button>
      </header>
      <p className="order-chat-consent-note">{notice}</p>
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
        <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
        <span>I understand that call metadata and any approved recording are retained for 7 days.</span>
      </label>
      {error && <p className="order-chat-error" role="alert">{error}</p>}
      <button
        type="button"
        disabled={!enabled || !accepted}
        onClick={() => void logCall("initiated")}
      >
        Start protected voice call
      </button>
    </section>
  </div>;
}
