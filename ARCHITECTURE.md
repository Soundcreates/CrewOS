# CrewOS architecture

This describes the architecture in the current worktree. The research report contains a proposed destination stack; it is not a description of the implementation below.

## Report target architecture

The report's destination is a TypeScript/Node control plane, durable agent workflows, a guarded Solari execution plane, and a React dashboard. This diagram describes that target; the next section shows what the code currently runs.

```mermaid
flowchart LR
  UI[React or Next dashboard\n2D canvas office] <-->|JSON HTTP and WebSocket| Control[TypeScript Node control plane\nAuth · EmployeeSpec · API · context]
  Clients[CLI and MCP callers] -->|HTTP and JSON-RPC Tasks| Control
  Control --> DB[(PostgreSQL\nstructured data and audit events)]
  Control --> Vector[(Pinecone or Chroma\nsemantic memory)]
  Control --> Durable[Temporal or equivalent\ndurable workflows]
  Durable --> Runtime[Agent runtime\nplanner · policy · executor · verifier · memory]
  Runtime --> Gateway[Policy-enforced MCP tool gateway]
  Gateway --> Solari[Solari isolated browser · sandbox · desktop]
  Gateway --> Services[External services\nJira · configured APIs]
  Runtime <--> DB
  Runtime <--> Vector
```

## Current system

```mermaid
flowchart LR
  Browser[Browser dashboard\nReact · Vite · Konva] -->|same-origin JSON HTTP| App[Node.js 22 service\nbackend/server.mjs]
  Browser -. shared domain helpers .-> Core[lib/ · solari-crew-core]
  Browser <-->|authenticated WebSocket\n/api/live| App
  Cli[Node SDK and CLI] -->|HTTP API| App
  McpCaller[MCP client] -->|JSON-RPC and Tasks\n/mcp| App

  App --> DbLayer[backend/lib/db.mjs]
  App --> Core
  DbLayer --> Sqlite[(SQLite\nlocal development)]
  DbLayer --> Postgres[(Neon PostgreSQL\npooled · production)]
  App <-->|same-origin auth proxy| NeonAuth[Neon Managed Better Auth]
  App --> Memory[backend/src/services/memory.ts · compiled ESM]
  Memory --> Sqlite
  Memory -. optional vectors .-> Pinecone[(Pinecone)]
  App --> LlmProvider[backend/lib/llm-provider.mjs\nOpenAI-compatible API client]
  LlmProvider -->|development in Compose| LocalLlm[host.docker.internal:8317]
  LlmProvider -->|production| OpenRouter[OpenRouter API]
  App --> Solari[Solari SDKs\nbrowser · desktop · sandbox]
  App --> Jira[Jira Cloud\nOAuth integration]
  App --> ExternalMcp[Workspace MCP servers]
```

### Application and UI

- `backend/server.mjs` is the Node.js 22+ ESM application composition root. It uses Node's HTTP server directly and currently owns central URL dispatch, authentication, RBAC, static asset delivery, and several larger domain flows. Extracted TypeScript modules compile from `backend/src/` into `backend/build/`.
- `backend/README.md` documents the backend folder layout. Route-facing data operations, reusable services, integrations, security/auth helpers, infrastructure helpers, and the Node SDK are grouped under `backend/src/`; the LangGraph pipeline and workflow snapshots live under `backend/workflows/`.
- `frontend/src/main.jsx` implements the manager and employee dashboard in React. `frontend/vite.config.mjs` uses the standard Vite workspace layout; `frontend/index.html` is the app entry and `frontend/dist/` is the production bundle. The service serves that built dashboard and static assets from `frontend/public/`, including the desktop viewer.
- The office floor plan uses a lazily loaded React/Konva scene. The lightweight overview retains a separate preview.
- The browser calls same-origin `/api/*` routes. `/api/live` sends authenticated workspace change notifications over WebSocket; desktop video uses the Solari stream path through the live viewer.
- The Node SDK in `backend/lib/client.mjs` and CLI in `backend/bin/crewos.mjs` use the same authenticated HTTP API. `/mcp` exposes the MCP JSON-RPC endpoint and Tasks extension.

### Shared core package

- `lib/` builds as the standalone `solari-crew-core` npm package. It has no runtime dependencies and does not call the database, providers, network, or LLMs.
- The package exports EmployeeSpec and provenance helpers, pure policy evaluation and tool catalogs, simulation scoring and simulated refund verification, meeting context and memory formatting, media type/evidence helpers, memory chunking and ranking, MCP/browser input checks, and workflow progress helpers.
- The frontend and backend import these functions by package name inside the npm workspace. `npm pack --workspace solari-crew-core` packages only the compiled JavaScript and type declarations for installation by another project.

### Workflow and policy path

1. A manager or MCP caller submits a task.
2. `backend/server.mjs` loads the versioned EmployeeSpec, org-scoped memory, and granted tool catalog, then asks the planner for proposed steps when an OpenRouter key is available.
3. The policy layer checks every proposed action. Denials stop the workflow; approval-required actions pause for manager input.
4. The executor routes approved calls to built-in providers. MCP connections can be registered and their tool schemas discovered. External MCP dispatch requires a trusted operator-provided ESM verifier (`MCP_VERIFIER_MODULE`), and its postcondition check runs after the result; absent, failed, or negative verification leaves the workflow unverified. The remote server's `readOnlyHint` is not trusted as verification. Verified completions and recorded terminal failures can become separately typed episodic memories.
5. Events, tool runs, approvals, task status, simulation snapshots, and memory records are persisted in the database.

The queue is implemented in this application, with a separate worker process in production. New tasks use a checkpointed LangGraph ReAct graph; legacy tasks retain their recorded runtime. PostgreSQL action records govern external effects, with lease generations, exact-action approvals, and Jira reconciliation. Durable background jobs handle dashboard imports, simulations, meetings, memory indexing/deletion, and Slack notifications. Workers poll the database, claim workflows with expiring leases, heartbeat while running, persist each verified step with the workflow cursor, and retry bounded safe steps. Meeting preparation, discussion, and orchestration use per-operation leases too; expired work returns to a retryable meeting state. Workflow concurrency is capped per worker, and employee claims are serialized so one employee has at most one working task. Background jobs have their own bounded worker slots. Browser objects for active workflows are held in a process-local map, so active browser work is not yet a stateless multi-host service.

### Persistence and integrations

- `backend/lib/db.mjs` uses Node's built-in SQLite and local password sessions in development. Production uses `pg.Pool` with Neon’s pooled PostgreSQL URL and requires `NEON_AUTH_BASE_URL` for the matching Managed Better Auth branch. Schema migrations use transaction-scoped advisory locks so they work through Neon’s transaction-mode pooler. The same-origin `/api/auth/neon/*` proxy preserves Neon’s httpOnly cookies and strips CrewOS-owned cookies; the API validates the Neon session before mapping the verified identity to the app's `users.auth_user_id`, workspace memberships, and role-scoped app session. Neon Auth owns passwords and identity; CrewOS retains workspace roles and invitations.
- Employee specs, versions, workflow/task state, events, integrations, meetings, simulations, and relational memory are stored in SQLite or PostgreSQL.
- Agent messages store a type, content, evidence IDs, and optional delegation goal. Delegation requests remain pending until a manager accepts or declines; acceptance creates a linked workflow that still passes through the planner, policy, executor, and verifier.
- Memory retrieval uses local SQLite lexical/vector fallback. Pinecone dense retrieval is optional and isolated by organization namespace. Development embeddings use the configured local OpenAI-compatible endpoint; production embeddings use OpenRouter. Without credentials, the app retains local retrieval and fallback planner behavior.
- Solari handles isolated browser, desktop, and sandbox execution. Manager-only sandbox and desktop controls can save named snapshots, pause/resume an environment, and restore a saved snapshot; snapshot IDs are stored as workspace-scoped environment metadata. All model calls pass through `backend/lib/llm-provider.mjs`, which routes development traffic to the local endpoint (`127.0.0.1` for a host process, `host.docker.internal` for Compose) and production traffic to OpenRouter. Jira credentials and other integration secrets entered in Settings are encrypted with `APP_MASTER_KEY`; external MCP bearer tokens are also encrypted.
- Jira API calls run from the backend Jira adapter, and outbound MCP requests run from the backend policy gateway. Those calls pass through app authorization and policy checks but do not execute inside a Solari guest; reconcile this boundary with the report's broad isolation statement before production acceptance.

## Difference from the report's proposal

| Report proposal | Current implementation |
| --- | --- |
| TypeScript / Node.js | Node.js ESM; typed application modules are grouped by route, service, integration, security/auth, infrastructure, and SDK responsibility under `backend/src/`, then compiled to ESM before npm start/dev/test. The main API dispatcher, database persistence/migration layer, and Solari SDK execution adapter remain JavaScript |
| PostgreSQL as the structured database | Neon PostgreSQL and Managed Better Auth required in production; SQLite with local password auth for development; live acceptance remains open |
| Temporal durable workflows | PostgreSQL-backed queue and action ledger, LangGraph checkpoints, and separate API/worker processes |
| React or Next.js dashboard | React dashboard built with Vite; the desktop viewer remains a small static page |
| 2D canvas renderer | React/Konva office renderer |
| Pinecone or Chroma vector store | Optional Pinecone plus SQLite fallback |
| Multimodal memory | Supported images and audio are converted to source-labeled text and use the document memory provenance/retrieval path; originals are not retained, and video/Solari replay ingestion is not implemented |
| All agent actions execute inside Solari environments | Browser, desktop, and sandbox tools do; Jira API and external MCP requests execute from the backend policy gateway, so the intended isolation boundary needs reconciliation |
| WebSocket office updates | Authenticated WebSocket change notifications plus HTTP refreshes |
| External MCP execution with verification | Discovery is available; a trusted operator verifier module is supported, but dispatch stays blocked until one is configured and independently verifies each action |

These differences keep local development runnable with few services. They do not imply the report's live, concurrency, production, or deployment gates have passed. PostgreSQL runtime acceptance, external-provider acceptance, stress testing, and production deployment remain open.

## Local startup

Run `npm start` with Node.js 22.5 or newer. SQLite is created under `./data` by default. See [README.md](README.md) for optional environment variables, provider setup, and the local demo.

## Private pilot boundaries

Native Slack OAuth, account linking, approved channels, signed commands, durable input deduplication, and a notification outbox are implemented independently of Solari browser profiles. Slack and web submissions create the same version-pinned workflows; risky actions are reviewed inside CrewOS. One Slack team maps to one CrewOS workspace.

Pilot probation exercises the production ReAct graph with controlled adapters for each supported grant. Deployment records bind the spec, runtime, policy revision and required runs. Jira issue creation includes a stable operation label and independent field/label verification; verified artifacts project into the dashboard and linked meeting actions follow workflow outcomes. An uncertain write is held for reconciliation.

Production pilot mode permits Jira creation, public search and simulated refunds. Browser/desktop automation, deletion, external MCP execution and autonomous schedules remain outside that release. Database migrations preserve existing history. See [PILOT_RUNBOOK.md](PILOT_RUNBOOK.md) for operations, restore procedures and the live acceptance checklist.
