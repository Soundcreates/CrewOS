# CrewOS

Local prototype for versioned AI employee specs, policy-gated tasks, evaluations, memory, meetings, and Solari sessions.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the as-built stack and its differences from the research proposal.

## Run with Docker

With Docker Compose installed, start the app and its persistent local database with:

```sh
docker compose up --build
```

Open `http://127.0.0.1:4173`. Compose builds the Vite frontend and serves it from the Node backend. Local password auth and SQLite work out of the box; SQLite data persists in the `crewos_data` volume. `docker compose down` keeps that data, while `docker compose down -v` deletes it. The app does not use Redis or require a separate local PostgreSQL service. To use Neon instead, copy `.env.example` to `.env` and set the matching `DATABASE_URL` and `NEON_AUTH_BASE_URL` values for the same Neon branch; Compose loads `.env` when present. Keep `APP_MASTER_KEY` set if the app needs to encrypt integration keys.

## Run locally

- Node.js 22.5 or newer
- Python 3 for PDF and DOCX extraction
- Solari and OpenAI API keys for live environments and LLM features
- An Atlassian OAuth 2.0 (3LO) app for Jira issue actions

The project has three npm workspaces: `frontend/` contains the React/Vite app, `backend/` contains the Node service and its database/provider adapters, and `lib/` is the reusable core package. The frontend follows Vite's standard `index.html`, `src/`, and `public/` layout. For hot reload, run `npm run dev:backend` and `npm run dev:frontend` in separate terminals; Vite listens on port 5173 and proxies API and WebSocket traffic to the backend on port 4173. `npm run build` builds all three workspaces, and the backend serves the production assets from `frontend/dist/`. The report allows React or Next.js, so this project uses React with Vite.

`lib/` is the standalone `solari-crew-core` workspace package. It contains LLM-independent EmployeeSpec, policy evaluation, simulation scoring and verification, meeting context, memory and media helpers, MCP/browser input validation, and workflow progress logic. It has no runtime dependencies and makes no database, network, or model calls. The frontend and backend already import it by package name; after publishing, another project can use `import { evaluatePolicy } from 'solari-crew-core'`. Package source and build instructions are in [lib/README.md](lib/README.md).

```sh
npm install
export APP_MASTER_KEY="$(openssl rand -base64 32)"
npm start
```

Open `http://127.0.0.1:4173`. Local development uses `./data/crewos.sqlite` and local password auth by default; set `DATABASE_FILE` to choose another SQLite file. For production, create a Neon project, enable Managed Better Auth on the database branch, then set `DATABASE_URL` to that branch's pooled PostgreSQL connection string and `NEON_AUTH_BASE_URL` to its full Auth endpoint (ending in `/auth`). Production startup requires both values. To use Neon locally, set the same branch-matched pair while keeping `NODE_ENV=development`; leaving both blank uses SQLite and local password auth. The database adapter supports Neon’s transaction-mode pooler, including migrations. `DATABASE_POOL_MAX` sets the PostgreSQL pool size (default 10). Set `APP_ORIGIN` to the deployed app origin. Session cookies use `Secure` automatically in production and on direct HTTPS; set `COOKIE_SECURE=true` behind a TLS-terminating proxy when running outside production. Add each app origin to Neon Auth's trusted domains and configure its email verification and delivery settings. The app proxies auth requests through its own origin, forwards Neon Auth cookies without the app session cookie, validates Neon Auth sessions server-side, then maps the verified identity to the app's workspace memberships and roles. See [.env.example](.env.example) for the variable names. Live Neon database and auth acceptance still needs a configured branch. Integration keys saved in the app require `APP_MASTER_KEY` (at least 24 characters) to encrypt them. Alternatively, set `SOLARI_API_KEY` and `OPENAI_API_KEY` in the server environment. Solari SDK packages are installed by `npm install`.
Open `http://127.0.0.1:4173`. Local development uses `./data/crewos.sqlite` and local password auth by default; set `DATABASE_FILE` to choose another SQLite file. For production, create a Neon project, enable Managed Better Auth on the database branch, then set `DATABASE_URL` to that branch's pooled PostgreSQL connection string and `NEON_AUTH_BASE_URL` to its full Auth endpoint (ending in `/auth`). Production startup requires both values. To use Neon locally, set the same branch-matched pair while keeping `NODE_ENV=development`; leaving both blank uses SQLite and local password auth. The database adapter supports Neon’s transaction-mode pooler, including migrations. `DATABASE_POOL_MAX` sets the PostgreSQL pool size (default 10). Leave `APP_ORIGIN` blank for local use; set it to the deployed app origin behind a reverse proxy. Session cookies use `Secure` automatically in production and on direct HTTPS; set `COOKIE_SECURE=true` behind a TLS-terminating proxy when running outside production. Add each app origin to Neon Auth's trusted domains and configure its email verification and delivery settings. The app proxies auth requests through its own origin, forwards Neon Auth cookies without the app session cookie, validates Neon Auth sessions server-side, then maps the verified identity to the app's workspace memberships and roles. See [.env.example](.env.example) for the variable names. Live Neon database and auth acceptance still needs a configured branch. Integration keys saved in the app require `APP_MASTER_KEY` (at least 24 characters) to encrypt them. Alternatively, set `SOLARI_API_KEY` and `OPENAI_API_KEY` in the server environment. Solari SDK packages are installed by `npm install`.

See [MVP_DEMO_GUIDE.md](MVP_DEMO_GUIDE.md) for the local hire-through-meeting flow and optional recorded Solari desktop/browser exercises.

Install the Python parsers to extract uploaded PDF and DOCX files:

```sh
python3 -m pip install -r requirements.txt
```

`npm test` runs both Python document-extraction checks and the Node suite; it builds TypeScript and the dashboard first and does not start the app server.

The server binds to `127.0.0.1:4173` by default. Set `HOST`, `PORT`, and `APP_ORIGIN` when placing it behind a reverse proxy. Set `DATABASE_FILE` if the default local database path is unsuitable. `NEON_AUTH_BASE_URL` is branch-specific, so point each preview or staging deployment at the Auth endpoint paired with its `DATABASE_URL`.

## Scope

For Jira Cloud, configure an Atlassian OAuth 2.0 (3LO) integration and set `ATLASSIAN_OAUTH_CLIENT_ID`, `ATLASSIAN_OAUTH_CLIENT_SECRET`, and `ATLASSIAN_OAUTH_REDIRECT_URI` on the server. The callback URL must end in `/oauth/jira/callback`; request the `read:jira-work`, `write:jira-work`, and `offline_access` scopes. Workspace admins then connect Atlassian and choose a project in Settings. Jira issue deletion remains policy-gated.

Workspace admins can register external MCP servers in Settings. Endpoints must use HTTPS and resolve only to public addresses; optional bearer tokens are encrypted with `APP_MASTER_KEY`. Discovered tools become employee grant options and receive a manager-approval policy by default. External MCP calls and task input updates stay blocked before dispatch unless the server operator sets `MCP_VERIFIER_MODULE` to a trusted ESM file exporting `canVerifyMcpPostcondition(context)` and `verifyMcpPostcondition(context)`. The first function must return `true` only for tools with a configured verifier, before any request is sent. The second receives the org, connection, tool, input, result, goal, and expectation; it must independently check the external postcondition and return `{ verified: true, evidence }` only when the read-back matches. The module runs as trusted server code and may receive the connection bearer token; never point it at workspace-supplied code. A missing, failed, or negative verifier keeps the workflow unverified, and remote read-only hints do not count. Task cancellation remains available for already-running tasks. MCP protocol requests and responses are recorded in the workspace event log.

The optional concurrency check is `node backend/scripts/stress-workflows.mjs --confirm-simulated-workflows`. Against a running test service, it creates up to `STRESS_WORKFLOW_COUNT` one-dollar simulated refund workflows, polls at `STRESS_POLL_INTERVAL_MS`, and requires observing at least two workflows in `working` state at once; it does not call a payment processor. Set `CREWOS_URL`, `CREWOS_EMAIL`, and `CREWOS_PASSWORD`, and review the created audit records afterward.

For semantic memory at scale, set `PINECONE_INDEX_HOST` and `PINECONE_API_KEY` to a Pinecone dense index configured with cosine similarity and the same dimensions as `OPENAI_EMBEDDING_MODEL` (the default `text-embedding-3-small` uses 1536). Each organization is stored in its own Pinecone namespace. Migrate existing local embeddings with `npm run memory:migrate`; keep `DATABASE_FILE` pointed at the SQLite database being migrated. The app keeps SQLite lexical retrieval as a local fallback if Pinecone is not configured or unavailable. See [Pinecone index targeting](https://docs.pinecone.io/guides/manage-data/target-an-index) and its [production guidance for tenant namespaces](https://docs.pinecone.io/guides/operations/moving-to-production).

Managers can also index supported images and audio through the existing document flow. OpenAI converts images to descriptions/OCR text and audio to transcripts; only that source-labeled text and its MIME type are retained and indexed. Original media is not stored. Video and Solari replay ingestion are not supported.

The Reports dashboard estimates OpenAI token cost when `PROVIDER_PRICING_JSON` is set to a JSON object keyed by `provider/model`, with `inputUsdPerMillion` and `outputUsdPerMillion` rates. Example: `{"openai/gpt-4o-mini":{"inputUsdPerMillion":0,"outputUsdPerMillion":0},"openai/text-embedding-3-small":{"inputUsdPerMillion":0,"outputUsdPerMillion":0}}`. Replace zeroes with the rates for your provider account. These estimates apply the configured rates to recorded token usage and mark models without configured rates; they are not invoice totals. Managers can view Solari-reported usage for up to 25 recent browser sessions recorded in their workspace, separately from OpenAI estimates.

The Node SDK is exported from `backend/lib/client.mjs`; `CrewOSClient` provides authenticated methods for organization identity, employee creation/listing, simulation runs, and workflows. The `crewos` CLI uses the same API. Set `CREWOS_URL`, `CREWOS_EMAIL`, and `CREWOS_PASSWORD`, then run `node ./backend/bin/crewos.mjs me` (or install the package to use the `crewos` executable). The SDK detects local or Neon Auth, keeps the provider and workspace session cookies for the request, then signs out and closes the session after each CLI invocation. In Neon mode, use a verified Neon Auth account that already belongs to a workspace.

To exercise bounded workflow concurrency against a running CrewOS service, deploy at least two test employees whose only granted tool is the simulated `payments.refund` tool, then set `CREWOS_URL`, `CREWOS_EMAIL`, `CREWOS_PASSWORD`, and optionally `STRESS_WORKFLOW_COUNT` (2–64). Run `node ./backend/scripts/stress-workflows.mjs --confirm-simulated-workflows`. It creates $1 simulated refund tasks, requires observed overlap between at least two working workflows, waits for terminal states, and emits a JSON evidence summary; no payment provider is called. The check writes simulated refund and audit records to that workspace.

To independently grade verified workflow outcomes, set `OPENAI_EVALUATOR_MODEL` to a model distinct from `OPENAI_MODEL` and configure an OpenAI key. Grades use the task goal, role metrics, and verifier evidence; they are recorded with workflow results and do not replace deterministic policy or execution verification. Evaluator failures do not change task completion.

The EmployeeSpec compiler stores provenance by field. Model citations are kept only when the source name belongs to the selected notes/documents and the quoted excerpt occurs in that source; uncited draft fields are marked as unattributed, and manager edits replace stale citations for the fields changed.

`payments.refund` is a policy-gated simulated tool for exercising the workflow path against a stub ledger. It records an org-scoped simulated refund, verifies the stored amount and case, and never calls a payment processor or moves funds. Managers can review entries through `GET /api/refunds` or the SDK/CLI (`client.refunds()` / `crewos refunds list`).

This is a local MVP. It polls a database-backed workflow queue with bounded concurrency, expiring worker leases, and crash recovery. Meeting preparation, discussion, and orchestration also use expiring leases and recover stale states after a process crash. SQLite leases coordinate processes sharing one file and remain a single-host option; PostgreSQL leases can be shared across hosts, but multi-host recovery and concurrency still need acceptance checks. Evaluation runs ask the employee planner to propose scenario actions. ALLOW actions execute only through the simulated refund ledger, bounded sandbox echo, public browser reads, or read-only browser assertions, and must have verified evidence; unsupported ALLOW actions are rejected. Simulation browser requests allow only GET/HEAD traffic, and Jira/MCP actions are policy-only during probation. Live validation of simulation evidence and replays remains open. Managers can open a read-only live view of running desktop sessions and refreshed screenshots of active workflow browsers. Live PostgreSQL, Pinecone retrieval, Solari usage statistics, stress evidence, and production deployment gates from the research plan remain to be verified. Do not expose the prototype directly to the public internet.
