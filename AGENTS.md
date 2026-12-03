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

`corepack yarn build` and `npx tsc --noEmit` must pass before finishing a change. ESLint currently reports pre-existing errors (`@typescript-eslint/no-explicit-any` and `react-hooks/set-state-in-effect` in `CanvasBoard.tsx`); do not add new ones, and do not treat the pre-existing ones as blockers unless the task is to fix them.

## Architecture

- **Routing**: `src/app/page.tsx` is the board list; `src/app/board/[id]/` renders a board; `src/app/api/` contains route handlers.
- **Board state**: `src/store/useBoardStore.ts` is the single source of truth for elements, selection, viewport, tool, save status and board title. All mutations go through store actions.
- **Canvas**: `src/components/canvas/CanvasBoard.tsx` owns the Konva `Stage`, pointer/tool handling, rendering of every element type and the text-edit overlay. Element renderers are local components (`ShapeNode`, `TextNode`, `ImageNode`).
- **Persistence**: `src/lib/db.ts` uses `node:sqlite` (`DatabaseSync`) with tables `boards`, `elements`, `sessions`. Elements are stored as JSON plus a `z` order. `src/lib/uploads.ts` stores pasted images on disk.
- **Autosave**: `src/app/board/[id]/BoardView.tsx` debounces saves (700 ms) and uses `saveBoard` from `src/lib/boards-client.ts`.
- **Presence**: sessions are created on board open, heartbeat every 20 s and polled every 10 s. This only shows who is online; there is no real-time element sync, and concurrent saves are last-write-wins.
- **Types**: element types and the `CanvasElement` union are in `src/types/index.ts`; API payloads are in `src/types/api.ts`.

## Conventions

- TypeScript strict mode; import through the `@/*` alias.
- UI text and code comments are in Italian.
- Style with Tailwind utility classes and the existing neutral palette; avoid introducing CSS files or a component library.
- When adding an element type, update all of: `src/types/index.ts`, the store (state + create action), `CanvasBoard.tsx` (render + interaction), `Toolbar.tsx`, `PropertiesPanel.tsx`.
- Keep images out of the board JSON: upload through `/api/uploads` and store the returned URL, never base64 data.
- Lines attach to elements through `startId`/`endId`; keep endpoint resolution in `lineEndpoints`.
- Reuse `nanoid()` for element IDs and the existing position/size conventions.

## Gotchas

- Node.js 24+ is required by `node:sqlite`; the app is not deployable to runtimes without a persistent filesystem (uploads and SQLite live on disk).
- `data/` (SQLite database and uploads) and `.env*` are gitignored. Never commit them.
- `next.config.ts` enables `cacheComponents`, `partialPrefetching`, `turbopack` and `experimental.agentUpgrade: "security"`; check `node_modules/next/dist/docs/` before using Next.js APIs, this version differs from older knowledge.
- `src/app/board/[id]/Probe.tsx` is an unused debug component. Leave it alone unless the task explicitly asks to clean it up.
- The repository is a normal Git repo with remote `origin`; do not force-push.

## Verification

1. `npx tsc --noEmit`
2. `corepack yarn build`
3. For UI/canvas changes, manually verify create, select, drag, resize, delete and autosave in the browser.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
