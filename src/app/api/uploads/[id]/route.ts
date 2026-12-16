import { readImageUpload } from "@/lib/uploads";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  // la risposta dipende solo dall'immagine nel database, mai dalla request
  void new URL(request.url);
  const { id } = await params;
  const file = await readImageUpload(id);
  if (!file) {
    return Response.json({ error: "Immagine non trovata" }, { status: 404 });
  }

  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.data.byteLength),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
