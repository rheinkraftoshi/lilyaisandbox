# lilyaisandbox

Multi-provider remote cloud sandbox control plane and MCP workbench (`POST /api/mcp`).

No local host shell is executed and no mock sandboxes are seeded. All sandbox operations route to real remote cloud providers using credentials stored in server memory and optionally persisted in an AES-256-GCM encrypted **private** Hugging Face dataset (`vault` v4: keys, sandbox bindings, Modal volume registry, snapshot labels, encrypted sandbox secrets, and hashed MCP API tokens).

## Architecture

- **Backend**: Express + TypeScript (`server.ts`, port `3000`, `0.0.0.0`)
  - `server/providers.ts`: Provider schemas, capability flags, HTTPS URL validation, masking, secret scrubbing.
  - `server/providerAdapters.ts`: Remote adapters for `@vercel/sandbox`, `@upstash/box`, `modal`, and PandaStack REST (`/v1/sandboxes`), plus remote presence checks for reconciliation.
  - `server/keyManager.ts`: Credential pool, failover ordering, health checks, cooldowns, encrypted HF vault v4 sync hooks.
  - `server/sandboxManager.ts`: Lifecycle management, encrypted sandbox secret persistence & output redaction, Vercel `networkPolicy` enforcement, snapshot labels, Modal volume registry, and drift reconciliation (`reconcileResources`).
  - `server/mcpTokens.ts`: Scoped revocable MCP API tokens (`lily_mcp_...`, SHA-256 digests only) plus optional `MCP_API_KEY` env var support.
  - `server/hfVault.ts`: AES-256-GCM encrypted private HF dataset vault supporting v1 (keys), v2 (keys + bindings), v3 (+ volumes + snapshot labels), and v4 (+ encrypted sandbox secrets + hashed MCP tokens).
  - `server/mcp.ts`: JSON-RPC 2.0 MCP endpoint exposing 23 sandbox, file, snapshot, volume, reconcile, and router tools.
  - `server/auth.ts`: Passcode-to-12-hour bearer session auth (`requireAuth`) and scoped MCP auth (`requireMcpAuth`).
- **Frontend**: React 19 + Vite 8 + Tailwind CSS v4 (`src/`)

## Environment Variables

See `.env.example`:

| Variable | Purpose |
| --- | --- |
| `APP_PASSCODE` | Passcode used at `POST /api/auth/login` to obtain a 12h bearer session token (falls back to `VAULT_MASTER_KEY` when set). |
| `MCP_API_KEY` | Optional static bearer token accepted **only** on `POST /api/mcp` for external MCP clients. |
| `VAULT_MASTER_KEY` | Secret key used to derive the AES-256-GCM vault encryption key. |
| `HF_TOKEN` | Hugging Face token with write access to a **private** dataset repository. |
| `HF_DATASET_REPO` | Private Hugging Face dataset repo (`owner/repo` or full HF dataset URL). |
| `HF_DATASET_BRANCH` | Dataset branch (defaults to `main`). |

## Provider Capability Matrix

| Provider | Isolation | Start/Stop | Exec | Files | Snapshots/Restore | Fork | Volumes | Live vCPU Resize | `allowHosts` Network Policy |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Vercel Sandbox** | Firecracker microVM | Yes | Yes | Yes | Yes | Yes | No | Yes (`2048 MiB / vCPU`) | Yes |
| **Upstash Box** | Docker container | Yes | Yes | Yes | Yes (restore creates new box) | Yes | No | No (`small`/`medium`/`large` tiers) | No |
| **Modal** | gVisor sandbox | No | Yes | Yes | No | No | Yes (`/workspace/volumes/<name>`) | No | No |
| **PandaStack** | Firecracker microVM | No | Yes | Yes (over exec) | No | No | No | No (template-managed) | No |

Notes:
- Sandbox secrets are encrypted inside the private Hugging Face vault when configured (otherwise held in server memory only), masked as `••••••••` in API responses, and redacted as `[REDACTED:KEY]` in command output.
- On non-Vercel providers, secret `allowHosts` values are informational labels; egress allowlisting is enforced only on Vercel Sandbox.
- Modal volumes do not expose file counts, byte totals, or custom size limits via the SDK; those metrics are omitted rather than fabricated.

## Authentication & MCP Usage

- **Workspace admin routes (`/api/*`)** require a 12-hour bearer session token from `POST /api/auth/login`.
- **`POST /api/mcp`** accepts either a workspace session token **or** a scoped MCP API token (created in the **MCP** tab via `POST /api/mcp/tokens`, or set via `MCP_API_KEY`). Scoped MCP tokens cannot read keys, manage tokens, or access other `/api/*` routes.

```bash
curl -X POST http://localhost:3000/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <mcp-api-token>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

If an upstream proxy firewall blocks plaintext shell commands (such as `curl` with chained operators), pass UTF-8 base64 payloads:
- `POST /api/sandboxes/:name/exec`: `commandBase64` (alternative to `command`)
- `PUT /api/sandboxes/:name/fs/file`: `contentBase64` (alternative to `content`)
- `POST /api/mcp`: `{"payloadBase64": "<base64 JSON-RPC object>"}` envelope, or `commandBase64` on `sandbox_exec` / `contentBase64` on `sandbox_write_file`

The browser UI automatically encodes those requests as base64.

Vault sync commits are serialized, cache repository privacy checks for 5 minutes, use a 30-second per-attempt timeout, and retry transient timeouts/`429`/`5xx` responses with backoff. Use **Push Vault** (`POST /api/keys/push`) to save in-memory state to Hugging Face without overwriting it; **Pull Vault** (`POST /api/keys/sync`) reloads the remote vault into memory.

## Drift Reconciliation

Run **Reconcile** in the Sandbox view (`POST /api/sandboxes/reconcile` or MCP tool `sandbox_reconcile`) to probe every bound sandbox and Modal volume. Confirmed `missing` remote resources can be pruned when `prune: true`; `unreachable` items (auth errors, timeouts, rate limits) are never pruned.

## Scripts

- `npm run dev` — Start Express + Vite dev server (`tsx server.ts`)
- `npm run build` — Build frontend bundle (`vite build`)
- `npm run start` — Start production server (`node server.ts`)
- `npm run lint` — Type-check with TypeScript (`tsc --noEmit`)
