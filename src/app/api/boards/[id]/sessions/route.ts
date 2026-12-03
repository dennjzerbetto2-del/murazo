import { boardExists, createSession, listActiveSessions } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  void new URL(request.url);
  const { id } = await params;
  if (!boardExists(id)) {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }
  return Response.json({ sessions: listActiveSessions(id) });
}

export async function POST(request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!boardExists(id)) {
    return Response.json({ error: "Board non trovata" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const name = typeof body?.name === "string" ? body.name : undefined;
  return Response.json(createSession(id, name), { status: 201 });
}
