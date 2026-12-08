"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_NAME_LENGTH, AVATARS, normalizeAvatar, normalizeName, randomAvatar } from "@/lib/session-profile";

interface NamePromptProps {
  initialName?: string;
  initialAvatar?: string;
  submitLabel?: string;
  onSubmit: (name: string, avatar: string) => void;
  /** Se assente il prompt è obbligatorio e non può essere chiuso. */
  onCancel?: () => void;
}

export default function NamePrompt({
  initialName = "",
  initialAvatar = "",
  submitLabel = "Entra",
  onSubmit,
  onCancel,
}: NamePromptProps) {
  const [value, setValue] = useState(initialName);
  const [avatar, setAvatar] = useState(() => normalizeAvatar(initialAvatar) || randomAvatar());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const normalized = normalizeName(value);
  const canSubmit = normalized.length > 0;

  const submit = () => {
    if (!canSubmit) return;
    onSubmit(normalized, avatar);
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-neutral-900/40 px-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="name-prompt-title"
      onKeyDown={(e) => {
        if (e.key === "Escape" && onCancel) {
          e.preventDefault();
          onCancel();
        }
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-xl">
            {avatar}
          </span>
          <div>
            <h2 id="name-prompt-title" className="text-base font-semibold text-neutral-900">
              Come ti chiami?
            </h2>
            <p className="text-xs text-neutral-500">Il nome e l&apos;avatar saranno visibili agli altri partecipanti.</p>
          </div>
        </div>

        <label htmlFor="name-prompt-input" className="mt-5 block text-xs font-medium text-neutral-600">
          Il tuo nome
        </label>
        <input
          id="name-prompt-input"
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={MAX_NAME_LENGTH}
          placeholder="Es. Mario Rossi"
          autoComplete="name"
          spellCheck={false}
          className="mt-1.5 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-400 focus:bg-white focus:ring-2 focus:ring-neutral-900/10"
        />

        <span className="mt-4 block text-xs font-medium text-neutral-600">Scegli un avatar</span>
        <div role="group" aria-label="Avatar" className="mt-1.5 grid grid-cols-6 gap-1.5">
          {AVATARS.map((emoji) => {
            const selected = emoji === avatar;
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => setAvatar(emoji)}
                aria-label={`Avatar ${emoji}`}
                aria-pressed={selected}
                className={`flex h-9 w-full items-center justify-center rounded-lg border text-lg transition-colors cursor-pointer ${
                  selected
                    ? "border-neutral-900 bg-neutral-100 ring-2 ring-neutral-900/15"
                    : "border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50"
                }`}
              >
                {emoji}
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-2 text-sm text-neutral-600 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer"
            >
              Annulla
            </button>
          )}
          <button
            type="submit"
            disabled={!canSubmit}
            className="px-4 py-2 text-sm font-medium text-white bg-neutral-900 rounded-lg hover:bg-neutral-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
