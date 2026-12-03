"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, StickyNote, Trash2, Users } from "lucide-react";
import { createBoard, deleteBoard, fetchBoards } from "@/lib/boards-client";
import type { BoardSummary } from "@/types/api";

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
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await fetchBoards();
      setBoards(list);
      setError(null);
    } catch {
      setError("Impossibile caricare le board. Il server è attivo?");
    } finally {
      setLoading(false);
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
      setCreating(false);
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
