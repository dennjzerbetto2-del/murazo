"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CloudOff, Loader2 } from "lucide-react";
import { useBoardStore } from "@/store/useBoardStore";
import type { SessionInfo } from "@/types/api";
import TemplateMenu from "@/components/ui/TemplateMenu";
import ExportMenu from "@/components/ui/ExportMenu";
import NamePrompt from "@/components/ui/NamePrompt";

interface BoardHeaderProps {
  sessions: SessionInfo[];
  currentSessionId: string | null;
  onRename: (name: string, avatar: string) => void;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}

function SaveIndicator() {
  const saveStatus = useBoardStore((s) => s.saveStatus);
  const lastSavedAt = useBoardStore((s) => s.lastSavedAt);
  const [, force] = useState(0);

  // aggiorna il testo relativo ("Salvato 2 min fa") senza salvataggi extra
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  if (saveStatus === "saving") {
    return (
      <span className="flex items-center gap-1.5 text-xs text-neutral-500">
        <Loader2 size={13} className="animate-spin" /> Salvataggio…
      </span>
    );
  }

  if (saveStatus === "unsaved") {
    return (
      <span className="flex items-center gap-1.5 text-xs text-red-600" role="status"
        title="Il server ha rifiutato alcune modifiche: sono visibili solo in questa scheda.">
        <CloudOff size={13} /> Modifiche non salvate
      </span>
    );
  }

  if (saveStatus === "error") {
    return (
      <span className="flex items-center gap-1.5 text-xs text-red-600">
        <CloudOff size={13} /> Errore di salvataggio
      </span>
    );
  }

  if (saveStatus === "saved") {
    const when = lastSavedAt ? relativeTime(lastSavedAt) : "";
    return (
      <span className="flex items-center gap-1.5 text-xs text-neutral-500" title={lastSavedAt ? new Date(lastSavedAt).toLocaleString("it-IT") : undefined}>
        <Check size={13} /> Salvato{when ? ` ${when}` : ""}
      </span>
    );
  }

  return null;
}

function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 10) return "ora";
  if (seconds < 60) return `${seconds}s fa`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min fa`;
  const hours = Math.round(minutes / 60);
  return `${hours} h fa`;
}

export default function BoardHeader({ sessions, currentSessionId, onRename }: BoardHeaderProps) {
  const boardTitle = useBoardStore((s) => s.boardTitle);
  const setBoardTitle = useBoardStore((s) => s.setBoardTitle);
  const role = useBoardStore((s) => s.role);
  const canRename = role === "admin";
  const [draft, setDraft] = useState(boardTitle);
  const [renaming, setRenaming] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const currentSession = sessions.find((session) => session.id === currentSessionId) ?? null;

  useEffect(() => {
    setDraft(boardTitle);
  }, [boardTitle]);

  useEffect(() => {
    document.title = boardTitle ? `${boardTitle} · Murazo` : "Murazo";
  }, [boardTitle]);

  const commit = () => {
    const next = draft.trim();
    if (!next) {
      setDraft(boardTitle);
      return;
    }
    if (next !== boardTitle) setBoardTitle(next);
  };

  return (
    <div className="absolute top-4 left-4 z-50 flex items-center gap-2 max-w-[calc(50vw-8rem)]">
      <Link
        href="/"
        onNavigate={(event) => {
          const status = useBoardStore.getState().saveStatus;
          if ((status === "unsaved" || status === "error" || status === "saving") &&
            !window.confirm("Ci sono modifiche non salvate. Vuoi uscire dalla board?")) {
            event.preventDefault();
          }
        }}
        title="Tutte le board"
        className="flex items-center justify-center w-9 h-9 bg-white rounded-xl shadow-lg border border-neutral-200 text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 transition-colors"
      >
        <ArrowLeft size={17} />
      </Link>

      <div className="flex items-center gap-3 bg-white rounded-xl shadow-lg border border-neutral-200 pl-3 pr-2 py-1.5 min-w-0 overflow-hidden">
        {canRename ? (
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
                inputRef.current?.blur();
              }
              if (e.key === "Escape") {
                setDraft(boardTitle);
                inputRef.current?.blur();
              }
            }}
            spellCheck={false}
            aria-label="Titolo della board"
            className="w-44 min-w-0 truncate text-sm font-semibold text-neutral-900 bg-transparent rounded-md px-1.5 py-1 outline-none hover:bg-neutral-100 focus:bg-neutral-100 focus:ring-2 focus:ring-neutral-900/10 transition-colors"
          />
        ) : (
          <span
            title="Solo l'amministratore può rinominare la board"
            className="w-44 min-w-0 truncate px-1.5 py-1 text-sm font-semibold text-neutral-900"
          >
            {boardTitle}
          </span>
        )}

        <span className="h-4 w-px bg-neutral-200 shrink-0" />

        <div className="shrink-0">
          <SaveIndicator />
        </div>

        {sessions.length > 0 && (
          <>
            <span className="h-4 w-px bg-neutral-200 shrink-0" />
            <div className="flex items-center shrink-0">
              {sessions.slice(0, 5).map((session, index) => {
                const isCurrent = session.id === currentSessionId;
                const className = `w-7 h-7 rounded-full flex items-center justify-center border-2 border-white ${
                  session.avatar ? "text-[15px] leading-none" : "text-[11px] font-semibold"
                } ${index > 0 ? "-ml-2" : ""} ${
                  isCurrent ? "ring-2 ring-neutral-900/20 cursor-pointer hover:brightness-110" : ""
                }`;

                return isCurrent ? (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => setRenaming(true)}
                    title={`${session.name} (tu) · Cambia nome e avatar`}
                    aria-label={`${session.name} (tu) · Cambia nome e avatar`}
                    className={className}
                    style={{ backgroundColor: session.color }}
                  >
                    {session.avatar || initials(session.name)}
                  </button>
                ) : (
                  <div
                    key={session.id}
                    title={session.name}
                    className={className}
                    style={{ backgroundColor: session.color }}
                  >
                    {session.avatar || initials(session.name)}
                  </div>
                );
              })}
              {sessions.length > 5 && (
                <div className="-ml-2 w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold text-neutral-600 bg-neutral-100 border-2 border-white">
                  +{sessions.length - 5}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <TemplateMenu />
      <ExportMenu />

      {renaming && currentSession && (
        <NamePrompt
          initialName={currentSession.name}
          initialAvatar={currentSession.avatar}
          submitLabel="Salva"
          onSubmit={(value, avatar) => {
            onRename(value, avatar);
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      )}
    </div>
  );
}
