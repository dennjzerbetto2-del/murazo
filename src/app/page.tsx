"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LayoutTemplate, Loader2, Lock, LogOut, Plus, StickyNote, Trash2, Users } from "lucide-react";
import {
  adminLogin,
  checkAdminSession,
  clearAdminToken,
  readAdminToken,
  storeAdminToken,
} from "@/lib/admin-client";
import { createBoard, createBoardFromTemplate, deleteBoard, fetchBoards } from "@/lib/boards-client";
import { deleteTemplate, fetchTemplates } from "@/lib/templates-client";
import type { BoardSummary, TemplateSummary } from "@/types/api";

function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  const today = new Date();
  const sameDay =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();

  if (sameDay) {
    return `Oggi, ${date.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`;
  }
  return date.toLocaleDateString("it-IT", { day: "2-digit", month: "short", year: "numeric" });
}

export default function Home() {
  const router = useRouter();
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [usingTemplateId, setUsingTemplateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authState, setAuthState] = useState<"checking" | "signed-out" | "admin">("checking");
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  /* -------------------------- accesso amministratore ----------------------- */

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      const stored = readAdminToken();
      if (!stored) {
        // fuori dal corpo sincrono dell'effetto: evita render a cascata
        await Promise.resolve();
        if (!cancelled) setAuthState("signed-out");
        return;
      }

      const valid = await checkAdminSession(stored).catch(() => false);
      if (cancelled) return;
      if (!valid) {
        clearAdminToken();
        setAuthState("signed-out");
        return;
      }
      setAdminToken(stored);
      setAuthState("admin");
    };

    void check();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogin = async () => {
    if (loggingIn) return;
    setLoggingIn(true);
    setLoginError(null);
    try {
      const token = await adminLogin(password);
      storeAdminToken(token);
      setLoading(true);
      setTemplatesLoading(true);
      setAdminToken(token);
      setPassword("");
      setAuthState("admin");
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause.message : "Accesso non riuscito.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = () => {
    clearAdminToken();
    setAdminToken(null);
    setBoards([]);
    setTemplates([]);
    setError(null);
    setAuthState("signed-out");
  };

  /* ------------------------------ dati board ------------------------------ */

  const load = useCallback(async () => {
    if (!adminToken) return;
    try {
      const [list, templateList] = await Promise.all([
        fetchBoards(adminToken),
        fetchTemplates(),
      ]);
      setBoards(list.boards);
      setGoogleConfigured(list.googleConfigured);
      setTemplates(templateList);
      setError(null);
    } catch {
      setError("Impossibile caricare board e template. Il server è attivo?");
    } finally {
      setLoading(false);
      setTemplatesLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    if (!adminToken) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [adminToken, load]);

  const handleCreate = async () => {
    if (!adminToken || creating) return;
    setCreating(true);
    setError(null);
    try {
      const board = await createBoard(adminToken);
      router.push(`/board/${board.id}`);
    } catch {
      setError("Creazione della board non riuscita.");
    } finally {
      // se si torna alla home lo stato non deve restare bloccato
      setCreating(false);
    }
  };

  const handleCreateFromTemplate = async (template: TemplateSummary) => {
    if (!adminToken || usingTemplateId) return;
    setUsingTemplateId(template.id);
    setError(null);
    try {
      const board = await createBoardFromTemplate(adminToken, template.id, template.title);
      router.push(`/board/${board.id}`);
    } catch {
      setError("Creazione della board dal template non riuscita.");
    } finally {
      // se si torna alla home lo stato non deve restare bloccato
      setUsingTemplateId(null);
    }
  };

  const [savingAccess, setSavingAccess] = useState<string | null>(null);
  const toggleAccess = async (board: BoardSummary) => {
    if (!adminToken || savingAccess) return;
    if (board.googleOnly && !window.confirm("Consentire l’accesso a chiunque abbia il link?")) return;
    setSavingAccess(board.id);
    setError(null);
    try {
      const response = await fetch(`/api/boards/${board.id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ googleOnly: !board.googleOnly }),
      });
      const result = await response.json();
      if (!response.ok) return setError(result.error);
      setBoards((items) => items.map((item) => item.id === board.id ? { ...item, googleOnly: result.googleOnly } : item));
    } catch {
      setError("Impossibile aggiornare l’accesso alla board.");
    } finally {
      setSavingAccess(null);
    }
  };

  const handleDelete = async (board: BoardSummary) => {
    if (!adminToken) return;
    const ok = window.confirm(`Eliminare la board "${board.title}"? L'operazione è definitiva.`);
    if (!ok) return;
    setBoards((prev) => prev.filter((b) => b.id !== board.id));
    try {
      await deleteBoard(adminToken, board.id);
    } catch {
      setError("Eliminazione non riuscita.");
      void load();
    }
  };

  const handleDeleteTemplate = async (template: TemplateSummary) => {
    if (!adminToken) return;
    const ok = window.confirm(`Eliminare il template "${template.title}"? L'operazione è definitiva.`);
    if (!ok) return;
    setTemplates((prev) => prev.filter((item) => item.id !== template.id));
    try {
      await deleteTemplate(adminToken, template.id);
    } catch {
      setError("Eliminazione del template non riuscita.");
      void load();
    }
  };

  if (authState === "checking") {
    return (
      <div className="min-h-screen bg-neutral-50 flex items-center justify-center">
        <div className="flex items-center gap-2 text-sm text-neutral-500">
          <Loader2 size={16} className="animate-spin" /> Verifica accesso…
        </div>
      </div>
    );
  }

  if (authState === "signed-out") {
    return (
      <div className="min-h-screen bg-neutral-50 flex items-center justify-center px-6">
        <div className="w-full max-w-sm">
          <div className="flex flex-col items-center text-center">
            <Image src="/logo.png" alt="" width={48} height={48} priority className="h-12 w-12" />
            <h1 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900">Murazo</h1>
            <p className="mt-1 text-sm text-neutral-600">
              Accedi come amministratore per creare e gestire le board.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleLogin();
            }}
            className="mt-6 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm"
          >
            <label htmlFor="admin-password" className="flex items-center gap-2 text-xs font-medium text-neutral-600">
              <Lock size={14} /> Password amministratore
            </label>
            <input
              id="admin-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              className="mt-1.5 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-400 focus:bg-white focus:ring-2 focus:ring-neutral-900/10"
            />
            {loginError && <p className="mt-2 text-xs text-red-600">{loginError}</p>}
            <button
              type="submit"
              disabled={loggingIn || password.length === 0}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {loggingIn && <Loader2 size={15} className="animate-spin" />}
              Entra
            </button>
          </form>

          <p className="mt-4 text-center text-xs leading-relaxed text-neutral-500">
            Apri il link della board per partecipare.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-50">
      <div className="max-w-5xl mx-auto px-6 py-14">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 text-neutral-900">
              <Image
                src="/logo.png"
                alt=""
                width={40}
                height={40}
                priority
                className="h-10 w-10"
              />
              <h1 className="text-3xl font-bold tracking-tight">Murazo</h1>
            </div>
            <p className="mt-2 text-sm text-neutral-600 max-w-md">
              Canvas infinito con post-it, forme, connessioni e frame. Le board vengono salvate in locale su SQLite.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLogout}
              title="Esci dall'area amministratore"
              className="flex items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 cursor-pointer"
            >
              <LogOut size={15} />
              Esci
            </button>
            <button
              type="button"
              onClick={() => void handleCreate()}
              disabled={creating}
              className="flex items-center gap-2 px-4 py-2.5 bg-neutral-900 text-white text-sm font-medium rounded-xl hover:bg-neutral-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {creating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              Nuova board
            </button>
          </div>
        </header>

        {error && (
          <div className="mt-6 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
        )}

        <section className="mt-10">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
            <LayoutTemplate size={14} />
            Template
            {!templatesLoading && <span className="text-neutral-400">({templates.length})</span>}
          </div>

          {templatesLoading ? (
            <div className="mt-4 flex items-center gap-2 text-sm text-neutral-500">
              <Loader2 size={16} className="animate-spin" /> Caricamento template…
            </div>
          ) : templates.length === 0 ? (
            <p className="mt-4 text-sm text-neutral-500">
              Nessun template. Apri una board e usa il pulsante Template per salvarne il contenuto.
            </p>
          ) : (
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {templates.map((template) => (
                <li
                  key={template.id}
                  className="group relative rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-neutral-300 transition"
                >
                  <div className="flex items-start gap-2.5 pr-7">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600">
                      <LayoutTemplate size={15} />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-neutral-900 line-clamp-2">{template.title}</h2>
                      <p className="mt-0.5 text-xs text-neutral-500">
                        {template.elementCount} {template.elementCount === 1 ? "elemento" : "elementi"} ·{" "}
                        {formatDate(template.updatedAt)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCreateFromTemplate(template)}
                    disabled={usingTemplateId !== null}
                    className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    {usingTemplateId === template.id ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Plus size={14} />
                    )}
                    Crea board dal template
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTemplate(template)}
                    title="Elimina template"
                    className="absolute top-3 right-3 p-1.5 rounded-lg text-neutral-400 opacity-0 group-hover:opacity-100 hover:bg-red-50 hover:text-red-600 focus:opacity-100 transition cursor-pointer"
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-10">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
            <Users size={14} />
            Le tue board
            {!loading && <span className="text-neutral-400">({boards.length})</span>}
          </div>

          {loading ? (
            <div className="mt-8 flex items-center gap-2 text-sm text-neutral-500">
              <Loader2 size={16} className="animate-spin" /> Caricamento…
            </div>
          ) : boards.length === 0 ? (
            <div className="mt-8 flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-neutral-300 bg-white/60 py-16 text-center">
              <StickyNote size={28} className="text-neutral-400" />
              <p className="text-sm text-neutral-600">Nessuna board ancora. Creane una per iniziare.</p>
              <button
                type="button"
                onClick={() => void handleCreate()}
                disabled={creating}
                className="mt-1 flex items-center gap-2 px-4 py-2 bg-neutral-900 text-white text-sm rounded-lg hover:bg-neutral-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Plus size={15} /> Crea la prima board
              </button>
            </div>
          ) : (
            <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {boards.map((board) => (
                <li key={board.id} className="group relative">
                  <Link
                    href={`/board/${board.id}`}
                    className={`block h-full rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-neutral-300 transition ${googleConfigured || board.googleOnly ? "pb-14" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-sm font-semibold text-neutral-900 line-clamp-2 pr-7">{board.title}</h2>
                    </div>
                    <p className="mt-1 text-xs text-neutral-500 font-mono truncate">{board.id}</p>
                    <div className="mt-4 flex items-center justify-between text-xs text-neutral-500">
                      <span>
                        {board.elementCount} {board.elementCount === 1 ? "elemento" : "elementi"}
                      </span>
                      <span>{formatDate(board.updatedAt)}</span>
                    </div>
                  </Link>
                  {(googleConfigured || board.googleOnly) && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={board.googleOnly}
                      aria-label={`Solo account Google per ${board.title}`}
                      disabled={savingAccess !== null}
                      onClick={() => void toggleAccess(board)}
                      className="absolute bottom-3 left-4 flex items-center gap-2 text-xs text-neutral-700 py-1 cursor-pointer disabled:opacity-60"
                    >
                      <span className={`flex w-8 rounded-full p-0.5 ${board.googleOnly ? "bg-neutral-900 justify-end" : "bg-neutral-300"}`}>
                        <span className="size-4 bg-white rounded-full shadow-sm" />
                      </span>
                      Solo account Google
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(board)}
                    title="Elimina board"
                    className="absolute top-3 right-3 p-1.5 rounded-lg text-neutral-400 opacity-0 group-hover:opacity-100 hover:bg-red-50 hover:text-red-600 focus:opacity-100 transition cursor-pointer"
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
