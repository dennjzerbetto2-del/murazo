import { deleteSession, touchSession } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

/** Heartbeat della sessione: mantiene vivo il partecipante. */
export async function PATCH(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const session = touchSession(id);
  if (!session) return Response.json({ error: "Sessione non trovata" }, { status: 404 });
  return Response.json(session);
}

/** Uscita dalla board. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id } = await params;
  deleteSession(id);
  return Response.json({ ok: true });
}
