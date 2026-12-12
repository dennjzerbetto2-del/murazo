import type { CanvasElement } from "@/types";
import type { TemplateDetail, TemplateSummary } from "@/types/api";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Richiesta fallita (${res.status}) ${text}`);
  }
  return (await res.json()) as T;
}

export async function fetchTemplates(): Promise<TemplateSummary[]> {
  const res = await fetch("/api/templates", { cache: "no-store" });
  const data = await json<{ templates: TemplateSummary[] }>(res);
  return data.templates;
}

export async function fetchTemplate(id: string): Promise<TemplateDetail | null> {
  const res = await fetch(`/api/templates/${id}`, { cache: "no-store" });
  if (res.status === 404) return null;
  return json<TemplateDetail>(res);
}

export async function createTemplate(
  token: string,
  input: {
    title?: string;
    elements: CanvasElement[];
    boardId?: string;
  }
): Promise<TemplateDetail> {
  const res = await fetch("/api/templates", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  return json<TemplateDetail>(res);
}

export async function renameTemplate(token: string, id: string, title: string): Promise<TemplateDetail> {
  const res = await fetch(`/api/templates/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title }),
  });
  return json<TemplateDetail>(res);
}

export async function deleteTemplate(token: string, id: string): Promise<void> {
  await fetch(`/api/templates/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
}
