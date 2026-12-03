import { nanoid } from "nanoid";
import { boardExists, createBoard, getBoard, listBoards } from "@/lib/db";

export async function GET(request: Request) {
  // riferimento esplicito alla request: la risposta è sempre dinamica
  void new URL(request.url);
  return Response.json({ boards: listBoards() });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const rawId = typeof body?.id === "string" ? body.id.trim() : "";
  const id = rawId || nanoid();
  const title =
    typeof body?.title === "string" && body.title.trim().length > 0
      ? body.title.trim()
      : "Board senza titolo";

  if (boardExists(id)) {
    return Response.json(getBoard(id));
  }

  return Response.json(createBoard(title, id), { status: 201 });
}
