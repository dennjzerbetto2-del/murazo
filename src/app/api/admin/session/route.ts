import { adminOnlyRejection } from "@/lib/board-auth";

/** Verifica il token admin conservato dal client. */
export async function GET(request: Request) {
  const forbidden = await adminOnlyRejection(request);
  if (forbidden) return forbidden;
  return Response.json({ admin: true });
}
