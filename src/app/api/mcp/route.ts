import { crossOriginRejection, jsonContentTypeRejection } from "@/lib/api-security";
import { boardPrincipalFromRequest } from "@/lib/board-auth";
import {
  JsonRpcError,
  JsonRpcErrorCode,
  jsonRpcFailure,
  jsonRpcSuccess,
  type JsonRpcId,
  type JsonRpcResponse,
} from "@/lib/mcp/protocol";
import {
  dispatchMcpMethod,
  type McpContext,
} from "@/lib/mcp/server";

/** Limite del body MCP: consente upload di immagini base64 fino a 20 MB. */
const MAX_MCP_BODY_BYTES = 32 * 1024 * 1024;

const JSON_HEADERS = { "Content-Type": "application/json" };

function isJsonRpcId(value: unknown): value is JsonRpcId {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    value === null
  );
}

/**
 * Elabora un singolo messaggio JSON-RPC.
 *
 * Restituisce `null` per le notifiche (senza `id`), che per specifica non
 * ricevono risposta.
 */
async function processMessage(
  message: unknown,
  context: McpContext
): Promise<JsonRpcResponse | null> {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return jsonRpcFailure(null, {
      code: JsonRpcErrorCode.InvalidRequest,
      message: "Richiesta JSON-RPC non valida",
    });
  }

  const record = message as Record<string, unknown>;
  if (record.jsonrpc !== "2.0" || typeof record.method !== "string") {
    const rawId = record.id;
    return jsonRpcFailure(isJsonRpcId(rawId) ? rawId : null, {
      code: JsonRpcErrorCode.InvalidRequest,
      message: "Richiesta JSON-RPC non valida",
    });
  }

  const hasId = Object.prototype.hasOwnProperty.call(record, "id");
  const rawId = record.id;
  if (hasId && !isJsonRpcId(rawId)) {
    return jsonRpcFailure(null, {
      code: JsonRpcErrorCode.InvalidRequest,
      message: 'Il campo "id" deve essere una stringa, un numero o null',
    });
  }

  // le notifiche (initialize/initialized, cancelled, ...) non producono risposta
  if (!hasId) return null;

  const id = rawId as JsonRpcId;
  const method = record.method;
  try {
    const result = await dispatchMcpMethod(method, record.params, context);
    return jsonRpcSuccess(id, result);
  } catch (error) {
    if (error instanceof JsonRpcError) {
      return jsonRpcFailure(id, {
        code: error.code,
        message: error.message,
        ...(error.data !== undefined ? { data: error.data } : {}),
      });
    }
    console.error(`[mcp] errore nel metodo ${method}`, error);
    return jsonRpcFailure(id, {
      code: JsonRpcErrorCode.InternalError,
      message: "Errore interno del server",
    });
  }
}

/**
 * Endpoint MCP Streamable HTTP.
 *
 * Supporta richieste JSON-RPC singole o in batch; risponde `application/json`
 * (consentito dalla specifica) e accetta i token admin/ospite in
 * `Authorization: Bearer <token>`.
 */
export async function POST(request: Request) {
  const csrf = crossOriginRejection(request);
  if (csrf) return csrf;
  const invalidType = jsonContentTypeRejection(request);
  if (invalidType) return invalidType;

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_MCP_BODY_BYTES) {
    return Response.json(
      jsonRpcFailure(null, {
        code: JsonRpcErrorCode.InvalidRequest,
        message: "Payload troppo grande",
      }),
      { status: 413, headers: JSON_HEADERS }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      jsonRpcFailure(null, {
        code: JsonRpcErrorCode.ParseError,
        message: "JSON non valido",
      }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  const isBatch = Array.isArray(body);
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  if (messages.length === 0) {
    return Response.json(
      jsonRpcFailure(null, {
        code: JsonRpcErrorCode.InvalidRequest,
        message: "Richiesta vuota",
      }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  const context: McpContext = {
    principal: await boardPrincipalFromRequest(request),
  };

  const responses: JsonRpcResponse[] = [];
  for (const message of messages) {
    const response = await processMessage(message, context);
    if (response) responses.push(response);
  }

  // solo notifiche: 202 Accepted senza corpo
  if (responses.length === 0) {
    return new Response(null, { status: 202 });
  }

  return Response.json(isBatch ? responses : responses[0], {
    status: 200,
    headers: JSON_HEADERS,
  });
}

/**
 * Stream SSE opzionale per le notifiche server->client. Il server non emette
 * notifiche applicative, quindi lo stream resta aperto con soli keepalive.
 * Senza `Accept: text/event-stream` risponde 405 come previsto dalla specifica.
 */
export async function GET(request: Request) {
  const accept = (request.headers.get("accept") ?? "").toLowerCase();
  if (!accept.includes("text/event-stream")) {
    return new Response(
      JSON.stringify({ error: "Usa POST per il protocollo MCP" }),
      {
        status: 405,
        headers: { ...JSON_HEADERS, Allow: "POST, DELETE" },
      }
    );
  }

  // riferimento esplicito alla request: la risposta è sempre dinamica
  void new URL(request.url);

  const encoder = new TextEncoder();
  let stop: () => void = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let ping: ReturnType<typeof setInterval> | null = null;

      const close = () => {
        if (closed) return;
        closed = true;
        if (ping) clearInterval(ping);
        try {
          controller.close();
        } catch {
          /* stream già chiuso */
        }
      };
      stop = close;

      try {
        controller.enqueue(encoder.encode(": connected\n\n"));
      } catch {
        close();
        return;
      }

      ping = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          close();
        }
      }, 15_000);

      request.signal.addEventListener("abort", close, { once: true });
      if (request.signal.aborted) close();
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

/** Chiusura sessione MCP: il server è stateless, quindi basta confermare. */
export async function DELETE(request: Request) {
  void new URL(request.url);
  return new Response(null, { status: 204 });
}
