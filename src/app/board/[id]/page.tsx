"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import BoardView from "./BoardView";

function BoardLoading() {
  return (
    <div className="w-screen h-screen flex items-center justify-center bg-neutral-50">
      <div className="flex flex-col items-center gap-3">
        <div className="w-6 h-6 rounded-full border-2 border-neutral-300 border-t-neutral-900 animate-spin" />
        <p className="text-sm text-neutral-500">Caricamento board…</p>
      </div>
    </div>
  );
}

function BoardRoute() {
  const params = useParams<{ id: string }>();
  const boardId = typeof params?.id === "string" ? params.id : null;
  return <BoardView boardId={boardId} />;
}

export default function BoardPage() {
  return (
    <Suspense fallback={<BoardLoading />}>
      <BoardRoute />
    </Suspense>
  );
}
