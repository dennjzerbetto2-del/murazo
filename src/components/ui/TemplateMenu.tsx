"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LayoutTemplate, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useBoardStore } from "@/store/useBoardStore";
import { readAdminToken } from "@/lib/admin-client";
import { createTemplate, deleteTemplate, fetchTemplate, fetchTemplates } from "@/lib/templates-client";
import { instantiateTemplate } from "@/lib/template-elements";
import type { CanvasElement } from "@/types";
import type { TemplateSummary } from "@/types/api";

export default function TemplateMenu() {
  const boardTitle = useBoardStore((s) => s.boardTitle);
  const role = useBoardStore((s) => s.role);
  const isAdmin = role === "admin";
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setTemplates(await fetchTemplates());
      setError(null);
    } catch {
      setError("Impossibile caricare i template.");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleToggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setName(boardTitle);
    setError(null);
    setNotice(null);
    setOpen(true);
    void load();
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const handleSave = async () => {
    if (saving) return;
    const token = readAdminToken();
    if (!token) {
      setError("Solo l'amministratore può salvare template.");
      return;
    }

    const state = useBoardStore.getState();
    const elements = state.order
      .map((id) => state.elements[id])
      .filter((el): el is CanvasElement => Boolean(el));

    if (elements.length === 0) {
      setError("Aggiungi almeno un elemento prima di salvare un template.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const created = await createTemplate(token, {
        title: name.trim() || state.boardTitle,
        elements,
      });
      setTemplates((prev) => [
        {
          id: created.id,
          title: created.title,
          elementCount: created.elements.length,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        },
        ...prev.filter((template) => template.id !== created.id),
      ]);
      setName(created.title);
      setNotice("Template salvato.");
    } catch {
      setError("Salvataggio del template non riuscito.");
    } finally {
      setSaving(false);
    }
  };

  const handleInsert = async (template: TemplateSummary) => {
    if (busyId) return;
    setBusyId(template.id);
    setError(null);
    try {
      const detail = await fetchTemplate(template.id);
      if (!detail) throw new Error("Template non trovato");
      if (detail.elements.length === 0) throw new Error("Template vuoto");

      const { viewport } = useBoardStore.getState();
      const center = {
        x: (window.innerWidth / 2 - viewport.x) / viewport.scale,
        y: (window.innerHeight / 2 - viewport.y) / viewport.scale,
      };
      useBoardStore.getState().addElements(instantiateTemplate(detail.elements, center));
      setOpen(false);
    } catch {
      setError("Inserimento del template non riuscito.");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (template: TemplateSummary) => {
    if (busyId) return;
    const token = readAdminToken();
    if (!token) {
      setError("Solo l'amministratore può eliminare i template.");
      return;
    }
    const ok = window.confirm(`Eliminare il template "${template.title}"? L'operazione è definitiva.`);
    if (!ok) return;

    setBusyId(template.id);
    setError(null);
    try {
      await deleteTemplate(token, template.id);
      setTemplates((prev) => prev.filter((item) => item.id !== template.id));
      if (notice) setNotice(null);
    } catch {
      setError("Eliminazione del template non riuscita.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Template"
        title="Template"
        className={`flex items-center justify-center w-9 h-9 bg-white rounded-xl shadow-lg border text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 transition-colors cursor-pointer ${
          open ? "border-neutral-400" : "border-neutral-200"
        }`}
      >
        <LayoutTemplate size={17} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Template"
          className="absolute right-0 top-full mt-2 z-50 w-80 rounded-xl border border-neutral-200 bg-white p-3 shadow-xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-neutral-900">Template</p>
              <p className="mt-0.5 text-[11px] text-neutral-500">
                Inserisci un template nella board oppure salva il contenuto attuale.
              </p>
            </div>
          </div>

          {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
          {notice && <p className="mt-2 text-xs text-green-700">{notice}</p>}

          <div className="mt-3 max-h-60 space-y-1 overflow-y-auto">
            {loading ? (
              <div className="flex items-center gap-2 px-1 py-3 text-xs text-neutral-500">
                <Loader2 size={14} className="animate-spin" /> Caricamento template…
              </div>
            ) : templates.length === 0 ? (
              <p className="rounded-lg border border-dashed border-neutral-200 px-3 py-4 text-center text-xs text-neutral-500">
                Nessun template. Salva questa board per crearne uno.
              </p>
            ) : (
              templates.map((template) => (
                <div
                  key={template.id}
                  className="flex items-center gap-1 rounded-lg border border-neutral-200 px-1.5 py-1 hover:border-neutral-300 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => void handleInsert(template)}
                    disabled={busyId !== null}
                    title={`Inserisci "${template.title}"`}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-neutral-50 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {busyId === template.id ? (
                      <Loader2 size={14} className="shrink-0 animate-spin text-neutral-500" />
                    ) : (
                      <Plus size={14} className="shrink-0 text-neutral-500" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-neutral-800">{template.title}</span>
                      <span className="block text-[10px] text-neutral-500">
                        {template.elementCount} {template.elementCount === 1 ? "elemento" : "elementi"}
                      </span>
                    </span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(template)}
                      disabled={busyId !== null}
                      title={`Elimina "${template.title}"`}
                      className="shrink-0 rounded-md p-1.5 text-neutral-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {isAdmin ? (
            <div className="mt-3 border-t border-neutral-200 pt-3">
              <label htmlFor="template-name" className="text-[11px] text-neutral-500">
                Salva la board come template
              </label>
              <div className="mt-1 flex gap-1">
                <input
                  id="template-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleSave();
                    }
                  }}
                  placeholder="Nome del template"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-lg border border-neutral-200 px-2 py-1.5 text-xs text-neutral-800 outline-none focus:ring-2 focus:ring-neutral-900/10"
                />
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  title="Salva template"
                  className="flex items-center justify-center rounded-lg bg-neutral-900 px-2.5 text-white hover:bg-neutral-800 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                </button>
              </div>
              <p className="mt-1 text-[10px] leading-tight text-neutral-400">
                Il template contiene tutti gli elementi della board, immagini incluse.
              </p>
            </div>
          ) : (
            <p className="mt-3 border-t border-neutral-200 pt-3 text-[10px] leading-tight text-neutral-400">
              Solo l&apos;amministratore può salvare o eliminare i template.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
