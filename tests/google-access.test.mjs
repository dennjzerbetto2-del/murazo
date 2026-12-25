import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const directory = await mkdtemp(join(tmpdir(), "murazo-google-access-"));
process.env.MURAZO_DB = join(directory, "test.db");
delete process.env.MURAZO_DATABASE_URL;
delete process.env.DATABASE_URL;
process.env.MURAZO_ADMIN_PASSWORD = "google-access-test";

const { GET: readBoard, PATCH } = await import("../src/app/api/boards/[id]/route.ts");
const { GET: openEvents } = await import("../src/app/api/boards/[id]/events/route.ts");
const { createAdminToken } = await import("../src/lib/admin-auth.ts");
const { createBoard, getDbDriver, listBoards } = await import("../src/lib/db.ts");

after(async () => {
  await (await getDbDriver()).close();
  await rm(directory, { recursive: true, force: true });
});

const url = (id) => `http://localhost/api/boards/${id}`;
const context = (id) => ({ params: Promise.resolve({ id }) });

test("accesso Google per singola board, revoca SSE e ripristino", async (t) => {
  const { SignJWT, generateKeyPair, exportJWK } = await import("jose");
  const { POST: login } = await import("../src/app/api/google/route.ts");
  const { id } = await createBoard();
  const other = await createBoard();
  const ctx = context(id);
  const request = new Request(url(id));
  const toggle = (googleOnly, admin = true) => PATCH(new Request(url(id), {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: admin ? `Bearer ${createAdminToken()}` : "",
    },
    body: JSON.stringify({ googleOnly }),
  }), ctx);

  const { GET: index } = await import("../src/app/api/boards/route.ts");
  const adminList = async () => (await index(new Request("http://localhost/api/boards", {
    headers: { Authorization: `Bearer ${createAdminToken()}` },
  }))).json();

  delete process.env.MURAZO_GOOGLE_CLIENT_ID;
  assert.equal((await adminList()).googleConfigured, false);
  assert.equal((await readBoard(request, ctx)).status, 200);
  assert.equal((await toggle(true)).status, 503);
  process.env.MURAZO_GOOGLE_CLIENT_ID = "test-client";
  assert.equal((await adminList()).googleConfigured, true);
  assert.equal((await toggle(true, false)).status, 401);
  const reader = (await openEvents(request, ctx)).body.getReader();
  await reader.read();
  assert.equal((await toggle(true)).status, 200);
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: access/);
  assert.equal((await reader.read()).done, true);
  assert.equal((await listBoards()).find(b => b.id === id).googleOnly, true);
  assert.equal((await readBoard(request, ctx)).status, 401);
  assert.equal((await openEvents(request, ctx)).status, 401);
  assert.equal((await readBoard(request, context(other.id))).status, 200);

  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const key = await exportJWK(publicKey);
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [key] }));
  const signIn = async (aud) => {
    const credential = await new SignJWT({ sub: "utente" })
      .setProtectedHeader({ alg: "RS256" }).setIssuedAt().setExpirationTime("5m")
      .setIssuer("https://accounts.google.com").setAudience(aud).sign(privateKey);
    return login(new Request("http://localhost/api/google", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential }),
    }));
  };
  assert.equal((await signIn("altro-client")).status, 401);
  const response = await signIn("test-client");
  assert.equal(response.status, 204);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  assert.equal((await readBoard(new Request(url(id), { headers: { cookie } }), ctx)).status, 200);
  process.env.MURAZO_GOOGLE_CLIENT_ID = "  ";
  const list = await adminList();
  assert.equal(list.googleConfigured, false);
  assert.equal(list.boards.find(b => b.id === id).googleOnly, true);
  assert.equal((await readBoard(request, ctx)).status, 401);
  assert.equal((await toggle(false)).status, 200);
  assert.equal((await readBoard(request, ctx)).status, 200);
});
