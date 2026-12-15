# CarePilot

A personal health companion that **remembers across sessions** using HydraDB. Built for the MEMORY2026 hackathon.

> Not medical advice. Call 911 in an emergency.

CarePilot is a demo app with no login. Anyone who can reach the server can read and write the memory of any `patientId`, so run it locally or on a private deployment and don't enter real health data.

## Run it

Requires Node 20.19+, 22.13+ or 24+ (see `engines` in `package.json`; CI uses Node 22).

```bash
cp .env.example .env.local
# Required: HYDRADB_API_KEY, NEBIUS_API_KEY
# Optional: HYDRADB_TENANT_ID, HYDRADB_BASE_URL, NEBIUS_BASE_URL, NEBIUS_CHAT_MODEL (blank = defaults)
npm install
npm run dev
# Open http://localhost:3000
```

The app starts without keys, but chat, seeding and import return an error until `HYDRADB_API_KEY` and `NEBIUS_API_KEY` are set.

### Demo flow

The full 90-second script is in [`DEMO.md`](DEMO.md).

1. Click **+ New** and enter a name. That creates an empty patient with no memory. Type **"I have a dry cough"** and you get a generic reply.
2. Switch to the **Maya** tab. Roster tabs seed their history into HydraDB the first time you open them (Maya: lisinopril 10mg for hypertension, a `MAY_CAUSE → dry cough` edge, a prior low-mood entry). HydraDB takes about 10 to 15 seconds to index a fresh seed.
3. Type **"I have a dry cough"** again. The **HydraDB Memory Ops** panel shows the agent's own `recall` and `traverse` calls, and the reply names lisinopril and its known dry-cough side effect.

The other roster tabs (Walter, Sam, Jordan, Aisha, Diego) each seed a different scenario; see `DEMO.md` and `src/lib/seed.ts`. **↻ Reset** clears the chat and the ops panel; seeded memory stays in HydraDB. Voice input and output use the browser Web Speech API (Chrome).

### Chart import (optional, feature-flagged)

Set `NEXT_PUBLIC_FEATURE_CHART_IMPORT=1` in `.env.local` to show **Connect records**. It imports the sample FHIR bundle in `data/sample-fhir-bundle.json` (conditions, medications, an allergy) into the current patient's memory through the same write path the agent uses. Re-importing the same bundle writes nothing new while the server is running.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `npm run build` / `npm start` | Next.js dev server, production build, production server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit tests (components, FHIR parser, API routes, agent loop, tools, HydraDB client) |
| `npm run demo` | Against a running server: seeds Maya, then sends "I have a dry cough" as the empty `cold` patient and as Maya, and prints both replies. Needs live keys; writes to HydraDB. |
| `npm run demo:import` | Against a running server: asks a fresh patient about a dry cough, imports the sample chart, asks again. Needs live keys; writes to HydraDB. |

Both demo scripts use `CAREPILOT_URL` (default `http://localhost:3000`).

## The three judging criteria

| Requirement | How it's met |
|---|---|
| **HydraDB as primary memory** | All patient facts live in HydraDB via `src/lib/hydra.ts`. No localStorage, no SQLite. |
| **Autonomous recall** | The Nebius agent calls `recall_context` and `find_related` tools on its own. Nothing is pre-fetched or hardcoded. |
| **Context-aware execution** | Cold session (no memory) → generic reply. Warm session (Maya seeded) → names propranolol and its known side effect. See `execution-logs.json`. |

## HydraDB integration

| Operation | Endpoint | Used for |
|---|---|---|
| Store node | `POST /memories/add_memory` | Medications, symptoms, conditions, mood |
| Store edge | `POST /memories/add_memory` (relationship text + `infer:true`) | MAY_CAUSE, TREATS, TAKES and other links |
| Semantic recall | `POST /recall/recall_preferences` | Agent's `recall_context` tool |
| Graph traversal | `GET /list/graph_relations_by_id` | Agent's `find_related` tool |

Memories are scoped per patient via `sub_tenant_id`. The `infer:true` flag lets HydraDB extract relationship triplets automatically. Only `src/lib/hydra.ts` touches the API; everything else goes through `src/lib/memory.ts`.

## Why HydraDB and not a table

The win is **relationships**, not rows. `Patient —TAKES→ Medication —MAY_CAUSE→ Symptom`: traversing that edge at recall time is what catches the lisinopril → dry cough link. A flat lookup can't do that.

## Stack

- **HydraDB**: memory graph (semantic recall + relationship traversal)
- **Nebius Token Factory**: `meta-llama/Llama-3.3-70B-Instruct` by default (`NEBIUS_CHAT_MODEL`), OpenAI-compatible tool calling
- **Next.js 15 + React 19 + TypeScript strict**: single app
- **Browser Web Speech API**: optional voice, no extra keys

## API endpoints

| Route | Method | Body | Description |
|---|---|---|---|
| `/api/chat` | POST | `{patientId, message, history?}` | Runs the agent loop; returns `{reply, memoryOps}` |
| `/api/seed` | POST | `{patientId}` | Seeds a roster patient's graph into HydraDB (`cold` stays empty) |
| `/api/init` | POST | `{patientId}` | Creates a new, empty patient |
| `/api/import-records` | POST | `{patientId, bundle?}` | Imports a FHIR bundle (defaults to the bundled sample) |
| `/api/logs` | GET | | Last 50 HydraDB trace ops. Returns 404 in production unless `ENABLE_TRACE_LOGS=1` |

Limits (no auth, so these are the only guard rails):

- Request bodies: 256 KB for `/api/chat`, 64 KB for seed and init, 512 KB for `/api/import-records`; malformed JSON or bad fields return 400, oversized bodies 413.
- `patientId`: 1 to 64 characters, no whitespace or control characters. `message`: 1 to 2000 characters. `history`: only `user`/`assistant` turns are kept, the last 20, each cut to 4000 characters.
- FHIR import: at most 200 bundle entries.
- Rate limits per client IP per minute: chat 20, seed 10, init 10, import 5. Over the limit returns 429 with `Retry-After`. The limiter is in memory, so it is per server instance and resets on restart. It identifies clients by the first `X-Forwarded-For` (or `X-Real-IP`) value, so it only holds up behind a proxy that sets that header itself, such as Vercel; on a directly exposed server a client can spoof it.
- Upstream HydraDB/Nebius errors are logged on the server; clients get a generic error message.

## File layout

```
src/lib/
  hydra.ts       ← HydraDB client (only file calling the API)
  memory.ts      ← capture / recall / relate
  agent.ts       ← Nebius agent loop, up to 4 tool rounds
  tools.ts       ← recall_context, find_related, remember
  seed.ts        ← roster patients seeded on demand
  fhir-import.ts ← FHIR bundle → memory events
  trace.ts       ← op logger (console + per-request collector + ring buffer)
  nebius.ts      ← OpenAI SDK → Token Factory
  types.ts       ← MemoryNode, RecalledChunk, GraphRelation, MemoryEvent
  contract.ts    ← shared API types
  validate.ts    ← request body parsing and validation
  rate-limit.ts  ← in-memory per-IP rate limiter
```

## Deliverables

- `execution-logs.json` — captured cold-vs-warm contrast with ops and verdict
- `DEMO.md` — 90-second demo script

## Other docs

- `ARCHITECTURE.md`, `SEED_DATA.md`: design and seed scenarios
- `CLAUDE.md`, `SETUP.md`, `BUILD_PLAN.md`, `PARALLEL_WORKFLOW.md`, `PROMPT_A_backend.md`, `PROMPT_B_frontend.md`: planning notes from the 8-hour hackathon build. They describe how the app was built, not how to set it up now; use the steps above.
