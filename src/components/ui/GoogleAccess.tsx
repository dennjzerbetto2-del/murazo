"use client";

import Script from "next/script";
import { useRef, useState } from "react";

type GoogleIdentity = {
  initialize(options: { client_id: string; callback: (response: { credential: string }) => void }): void;
  renderButton(target: HTMLElement, options: { locale: string; size: string }): void;
};

export default function GoogleAccess({ clientId }: { clientId: string }) {
  const button = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  async function login({ credential }: { credential: string }) {
    try {
      const response = await fetch("/api/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      });
      if (response.ok) return window.location.reload();
    } catch {
      // Il pulsante rimane disponibile per un nuovo tentativo.
    }
    setFailed(true);
  }

  function showButton() {
    const google = (window as Window & { google?: { accounts: { id: GoogleIdentity } } }).google;
    if (!google || !button.current) return setFailed(true);
    google.accounts.id.initialize({ client_id: clientId, callback: login });
    google.accounts.id.renderButton(button.current, { locale: "it", size: "large" });
  }

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 bg-neutral-50 text-center px-6">
      <h1 className="text-xl font-semibold text-neutral-900">Board riservata</h1>
      <p className="text-sm text-neutral-600">
        {clientId ? "Accedi con il tuo account Google per aprire la board." : "Accesso Google non configurato. Contatta l’amministratore."}
      </p>
      <div ref={button} />
      {clientId && <Script src="https://accounts.google.com/gsi/client" onReady={showButton} onError={() => setFailed(true)} />}
      {failed && <p role="alert" className="text-sm text-red-700">Accesso non riuscito. Riprova o ricarica la pagina.</p>}
    </main>
  );
}
