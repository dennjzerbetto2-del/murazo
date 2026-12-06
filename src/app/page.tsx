"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LayoutTemplate, Loader2, Plus, StickyNote, Trash2, Users } from "lucide-react";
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
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [usingTemplateId, setUsingTemplateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, templateList] = await Promise.all([fetchBoards(), fetchTemplates()]);
      setBoards(list);
      setTemplates(templateList);
      setError(null);
    } catch {
      setError("Impossibile caricare board e template. Il server è attivo?");
    } finally {
      setLoading(false);
      setTemplatesLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const board = await createBoard();
      router.push(`/board/${board.id}`);
    } catch {
      setError("Creazione della board non riuscita.");
    } finally {
      // se si torna alla home lo stato non deve restare bloccato
      setCreating(false);
    }
  };

  const handleCreateFromTemplate = async (template: TemplateSummary) => {
    if (usingTemplateId) return;
    setUsingTemplateId(template.id);
    setError(null);
    try {
      const board = await createBoardFromTemplate(template.id, template.title);
      router.push(`/board/${board.id}`);
    } catch {
      setError("Creazione della board dal template non riuscita.");
    } finally {
      // se si torna alla home lo stato non deve restare bloccato
      setUsingTemplateId(null);
    }
  };

  const handleDelete = async (board: BoardSummary) => {
    const ok = window.confirm(`Eliminare la board "${board.title}"? L'operazione è definitiva.`);
    if (!ok) return;
    setBoards((prev) => prev.filter((b) => b.id !== board.id));
    try {
      await deleteBoard(board.id);
    } catch {
      setError("Eliminazione non riuscita.");
      void load();
    }
  };

  const handleDeleteTemplate = async (template: TemplateSummary) => {
    const ok = window.confirm(`Eliminare il template "${template.title}"? L'operazione è definitiva.`);
    if (!ok) return;
    setTemplates((prev) => prev.filter((item) => item.id !== template.id));
    try {
      await deleteTemplate(template.id);
    } catch {
      setError("Eliminazione del template non riuscita.");
      void load();
    }
  };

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

          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={creating}
            className="flex items-center gap-2 px-4 py-2.5 bg-neutral-900 text-white text-sm font-medium rounded-xl hover:bg-neutral-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {creating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
            Nuova board
          </button>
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
                    className="block h-full rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-neutral-300 transition"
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
