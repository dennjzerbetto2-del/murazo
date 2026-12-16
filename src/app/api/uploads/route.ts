import { crossOriginRejection } from "@/lib/api-security";
import { MAX_UPLOAD_BYTES, readRequestBodyWithLimit, saveImageUpload } from "@/lib/uploads";

export async function POST(request: Request) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;

  const contentType = request.headers.get("content-type") ?? "";
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_UPLOAD_BYTES) {
    return Response.json({ error: "Immagine troppo grande" }, { status: 413 });
  }

  const data = await readRequestBodyWithLimit(request, MAX_UPLOAD_BYTES);
  if (!data) {
    return Response.json({ error: "Immagine troppo grande" }, { status: 413 });
  }

  const url = await saveImageUpload(data, contentType);
  if (!url) {
    return Response.json(
      { error: "Formato immagine non supportato o file troppo grande" },
      { status: 415 }
    );
  }

  return Response.json({ url }, { status: 201 });
}
