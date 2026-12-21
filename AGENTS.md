# Murazo — Agent Guide

Murazo is a local-first collaborative whiteboard built with Next.js 16 (App Router), React 19, Konva and Zustand. The UI copy is in Italian; keep it that way.

This guide is for coding agents working in this repository. The managed Next.js blocks at the bottom are written by `next dev`: do not remove or reorder them.

## Commands

```bash
corepack yarn dev       # dev server on http://localhost:3000
corepack yarn build     # production build
corepack yarn start     # serve production build
corepack yarn lint      # ESLint
npx tsc --noEmit        # type-check (primary gate)
```

Use Corepack: `yarn` is not installed globally, the project pins `yarn@1.22.22`.

`corepack yarn build` and `npx tsc --noEmit` must pass before finishing a change. ESLint currently reports pre-existing errors (`@typescript-eslint/no-explicit-any` and `react-hooks/set-state-in-effect` in a few client files); do not add new ones, and do not treat the pre-existing ones as blockers unless the task is to fix them.

## Architecture

- **Routing**: `src/app/page.tsx` is the board list; `src/app/board/[id]/` renders a board; `src/app/api/` contains route handlers.
- **Board state**: `src/store/useBoardStore.ts` is the single source of truth for elements, selection, viewport, tool, save status and board title. All mutations go through store actions.
- **Canvas**: `src/components/canvas/CanvasBoard.tsx` owns the Konva `Stage`, pointer/tool handling, rendering of every element type and the text-edit overlay. Element renderers are local components (`ShapeNode`, `TextNode`, `ImageNode`).
- **Persistence**: `src/lib/db.ts` is the async data layer shared by two drivers: `src/lib/db-sqlite.ts` (`node:sqlite`, default) and `src/lib/db-postgres.ts` (`pg`). SQLite uses `MURAZO_DB` (default `data/murazo.db`); PostgreSQL is selected when `MURAZO_DATABASE_URL` (or `MURAZO_DB`/`DATABASE_URL`) is a `postgres://` URL. Both use the same tables (`boards`, `elements`, `sessions`, `guests`, `board_ops`, `element_tombstones`, `comments`, `comment_tombstones`, `templates`, `uploads`); elements are stored as JSON plus a `z` order. PostgreSQL serializes writes per board with an advisory lock, matching SQLite's single-writer transaction. `src/lib/uploads.ts` stores pasted images as binary rows in `uploads` (`BLOB`/`BYTEA`); files already in `MURAZO_UPLOADS_DIR` are still served and lazily migrated into the database on first read.
- **Templates**: `templates` stores element snapshots. `/api/templates` lists them for everyone but creating, renaming and deleting them is admin-only; `POST /api/boards` with `templateId` creates a board from one, and the editor can insert a template into the current board. `src/lib/template-elements.ts` clones elements with fresh ids and remaps line endpoints; save/insert UI lives in `src/components/ui/TemplateMenu.tsx` and `src/app/page.tsx`.
- **Sync**: `src/lib/board-sync.ts` diffs Zustand state into incremental ops (upsert/delete/order/title), batches them and POSTs to `/api/boards/[id]/ops`. The server applies them transactionally, appends them to `board_ops` and fans them out over SSE (`/api/boards/[id]/events`) using `src/lib/board-events.ts`. Reconnects use `Last-Event-ID` (or `?since=`) to replay missed ops. Conflict policy is last-write-wins per element; deletes are recorded in `element_tombstones` so a late upsert cannot resurrect an element.
- **MCP**: `src/app/api/mcp/route.ts` exposes an MCP Streamable HTTP endpoint (JSON-RPC 2.0 in `POST`, optional `GET` SSE, `DELETE`); `src/lib/mcp/protocol.ts` holds JSON-RPC types and `src/lib/mcp/server.ts` defines tools/resources. Tools reuse the same data layer, ownership rules and Bearer auth (`Authorization: Bearer` admin or guest token); mutating tools go through `applyBoardOps` and `publishBoardEvent` so live clients see changes. Keep tool schemas, permissions and README's MCP table in sync when adding features.
- **Timer**: the board-wide countdown is stored in `boards.timer` (`BoardTimer` in `src/types/index.ts`) and synced as a `timer` op. Only admins start/stop it via `POST`/`DELETE /api/boards/[id]/timer`; clients compute the remaining time locally from `endsAt`, play a Web Audio chime at expiry and can switch between digital and analog display (per-browser preference). The widget can be dragged anywhere; its position is stored per user and board in `localStorage` (`murazo:timer-position:<id>`) and is never synced. With `hideTexts` the content of `text`/`sticky` elements is masked for everyone except its author until the timer ends; copying and export are blocked while masking is active (the data still travels in the shared snapshot).
- **Users and ownership**: `/` is the admin area, unlocked by `MURAZO_ADMIN_PASSWORD` (default `admin`); `/api/admin/login` returns a deterministic token stored in `localStorage`. Guests need no login: `POST /api/guests` issues a persistent anonymous identity (`guests` table) stored in `localStorage`, and the token is sent as `Authorization: Bearer` on ops. Every element has an optional `ownerId` (`admin` or a guest id); the server rejects ops that touch elements owned by another guest, and missing owners are treated as admin-owned. Admin-only APIs: list/create/delete boards, the legacy full-board PUT, and template mutations; the client mirrors the rules: non-owned elements can be selected/copied but not dragged, edited or deleted.
- **Comments**: threads are stored in the `comments` table (JSON, keyed by board_id + id) and synced through the op log as `comment_upsert` / `comment_delete` ops. Pins live in world coordinates and are rendered as a DOM overlay by `src/components/ui/CommentsLayer.tsx`; replies, resolve state and deletions update the whole thread. Author ids are always forced server-side from the request principal; deleting a comment/reply is allowed only to its author or the admin. `comment_tombstones` prevents late upserts from resurrecting deleted threads. Emoji pickers (`src/components/ui/EmojiPicker.tsx`, `src/lib/emojis.ts`) are shared by the toolbar (emoji element placed at the viewport center), properties panels and comment composers.
- **Viewport**: pan/zoom are per-user and stored in `localStorage` (`murazo:viewport:<id>`); they are intentionally not synced and not sent to the server.
- **Presence**: sessions are created on board open, heartbeat every 20 s and polled every 10 s. Cursor updates use ephemeral presence events; they are not saved to the document operation log.
- **Types**: element types and the `CanvasElement` union are in `src/types/index.ts`; API payloads are in `src/types/api.ts`; sync ops/events are in `src/types/sync.ts`.

## Conventions

- TypeScript strict mode; import through the `@/*` alias.
- UI text and code comments are in Italian.
- Style with Tailwind utility classes and the existing neutral palette; avoid introducing CSS files or a component library.
- When adding an element type, update all of: `src/types/index.ts`, the store (state + create action), `CanvasBoard.tsx` (render + interaction), `Toolbar.tsx`, `PropertiesPanel.tsx`. Sync is generic (it diffs the store), so no per-type sync code is needed, but element data must stay JSON-serializable.
- Keep images out of the board JSON: upload through `/api/uploads` and store the returned URL, never base64 data.
- Lines attach to elements through `startId`/`endId`; keep endpoint resolution in `lineEndpoints` (`src/lib/line-geometry.ts`). Deleting an element detaches its lines both client- and server-side.
- Reuse `nanoid()` for element IDs and the existing position/size conventions.
- Do not add `viewport` to sync ops or server saves: it is local to each user.

## Gotchas

- Node.js 24+ is required by `node:sqlite` (the default driver). With PostgreSQL both board data and uploaded images live remotely; legacy upload files on disk are only a read fallback and migration source.
- The SSE fan-out lives in process memory (`src/lib/board-events.ts`): it assumes a **single Node instance**. Multiple instances would need an external pub/sub and would break cross-instance broadcasts.
- `board_ops` grows over time (every drag batch is recorded); there is no compaction/snapshot job yet. Add one before very large boards or long-running sessions.
- The legacy `PUT /api/boards/[id]` can replace all elements and records a server snapshot in the op log. The UI no longer uses it; don't reintroduce it for normal saves.
- There is no user account system: admin access is a single shared password (`MURAZO_ADMIN_PASSWORD`, default `admin`) and guests are anonymous identities in `localStorage`. Anyone who knows a board id can read it. The admin password must be changed for any non-local deployment.
- Element ownership lives in the element JSON (`ownerId`), not in a database column. `src/lib/ownership.ts` is the shared (client-safe) source of truth; `src/lib/board-auth.ts` resolves admin/guest principals on the server. Do not trust a client-supplied `ownerId`: `applyBoardOps` overwrites it.
- `data/` (SQLite database and uploads) and `.env*` are gitignored. Never commit them.
- PostgreSQL schema is created automatically at startup (`CREATE TABLE IF NOT EXISTS` plus `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` migrations). Set `MURAZO_PG_POOL_MAX` to tune the pool (default 10); SSL options can be passed in the connection URL.
- Uploaded images live in the `uploads` table (max 20 MB each, read fully into memory) and are not garbage-collected when a board or element is deleted. Legacy files in `MURAZO_UPLOADS_DIR` are migrated lazily when requested.
- `next.config.ts` enables `cacheComponents`, `partialPrefetching`, `turbopack` and `experimental.agentUpgrade: "security"`; check `node_modules/next/dist/docs/` before using Next.js APIs, this version differs from older knowledge.
- `src/app/board/[id]/Probe.tsx` is an unused debug component. Leave it alone unless the task explicitly asks to clean it up.
- The repository is a normal Git repo with remote `origin`; do not force-push.

## Verification

1. `npx tsc --noEmit`
2. `corepack yarn build`
3. For UI/canvas changes, manually verify create, select, drag, resize and delete in the browser.
4. For sync changes, open the same board in two windows and verify element edits, deletes, ordering and title propagate; check reconnect by reloading one window and confirming it catches up.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
