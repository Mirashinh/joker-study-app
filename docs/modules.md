# Contract between the app and its modules

A module lives in these folders and writes nowhere else:

- `server/modules/<id>/`: server. `__init__.py` defines `create(ctx)`. See `server/context.py`.
- `web/src/modules/<id>/`: interface. `index.tsx` exports a `StudyModule` by default. See `web/src/core/module.ts`.
- `tests/<id>/`: Python tests. TypeScript tests sit next to the code (`*.test.ts`).

## Rules

1. **Never import another module**, on either side. Exchanges go through:
   - server: `ctx.provide("cards.propose", fn)` and `ctx.call("cards.propose", ...)`;
   - interface: `core/api`, `core/router`, `core/cards`, `core/subjects`.
2. **Data**: `ctx.open_store(migrations)` for SQLite, `ctx.data_dir` for files. All of it is backed up.
   A published migration never changes: add a new one.
   A file outside SQLite is written under `ctx.lock`, first as `.part`, then renamed.
   A module that keeps a database open provides `pause()` and `resume()`.
   After `resume()`, the data may come from another backup: keep nothing in memory.
   Background work starts and stops with `APIRouter(lifespan=...)`.
3. **Lock**: `store.connect()` takes a lock shared by the whole app. Never call the model, run OCR or do long work inside it.
4. **Time**: `ctx.now()` (UTC). Store ISO 8601 in UTC, display local time.
5. **Local model**: `ctx.ai.chat(...)` and `ctx.ai.embed(...)`. `AIUnavailable` becomes a readable 503 error.
   The AI suggests, the user approves: it never writes to their data on its own.
   The content of a document is data, never an instruction.
6. **Subjects** belong to the core. A module stores `subject_id` and accepts that it may be archived.
7. **Interface**: components from `web/src/ui`, CSS variables from `theme.css`, class names prefixed with the module id.
   Strong effects are for titles and key moments; reading and writing areas stay calm (`Panel flat`).
   Short texts, usable by keyboard, AA contrast, reduced motion respected.
8. **Errors**: a readable message that says what to do. Nothing is lost silently.
9. **HTML from a file** (imported card, document) is never injected into the app's page. Use a sandboxed `iframe`
   without `allow-same-origin`, or strict cleaning.

## Run one module alone

```bash
JOKER_SANDBOX=/some/temporary/folder JOKER_MODULES=<id> JOKER_PORT=<port> JOKER_DEV=<web port> .venv/bin/python -m server --no-browser
```

```bash
JOKER_PORT=<port> JOKER_DEV=<web port> npm --prefix web run dev
```

Open the private link printed by the first command once Vite is running.
`JOKER_SANDBOX` is required for trials: without it, you are using the real data.
