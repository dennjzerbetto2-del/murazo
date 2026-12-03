"use client";

import { useBoardStore } from "@/store/useBoardStore";
import { MousePointer2, Type, StickyNote, Square, Circle, Ellipse, Frame, Minus } from "lucide-react";

export default function Toolbar() {
  const { tool, setTool } = useBoardStore();

  const tools = [
    { id: "select" as const, icon: MousePointer2, label: "Seleziona" },
    { id: "text" as const, icon: Type, label: "Testo" },
    { id: "sticky" as const, icon: StickyNote, label: "Post-it" },
    { id: "rect" as const, icon: Square, label: "Rettangolo" },
    { id: "ellipse" as const, icon: Ellipse, label: "Ellisse (Shift + clic per cerchio)" },
    { id: "circle" as const, icon: Circle, label: "Cerchio" },
    { id: "frame" as const, icon: Frame, label: "Frame" },
    { id: "line" as const, icon: Minus, label: "Linea" },
  ];

  return (
    <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 bg-white rounded-xl shadow-lg border border-neutral-200 px-1.5 py-1 flex gap-0.5 pointer-events-auto">
      {tools.map((t) => {
        const Icon = t.icon;
        const active = tool === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => setTool(t.id)}
            aria-pressed={active}
            title={t.label}
            className={`flex items-center justify-center p-2 rounded-lg cursor-pointer transition-colors ${
              active
                ? "bg-neutral-900 text-white"
                : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
            }`}
          >
            <Icon size={18} strokeWidth={2} />
          </button>
        );
      })}
    </div>
  );
}
