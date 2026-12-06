# Antigravity ACP (preview)

The ACP integration is a separate local-agent route, not an HTTP API executor (the legacy HTTP/OAuth `antigravity` provider has been removed). It is opt-in and exposes only models discovered from the logged-in accounts (none are hardcoded).

## Safety contract

- ACP is disabled by default. A profile configuration alone does not enable it.
- Accounts are unlimited. Each account stores only a random 32-character hex `id`, a unique `name` (at most 40 characters, compared case-insensitively), and an `enabled` flag. List order is routing order. Duplicate ids or names, non-hex ids, and extra fields are rejected; dashboard input cannot choose a command, arguments, environment, credentials, or working directory.
- Workers are always derived from accounts; there is no deployment worker map. Zenith auto-discovers a trusted `agy_acp_server`/`agy_acp_server.par` executable (POSIX: executable, not group/other-writable, with a non-writable parent directory) and derives one worker per account (`agy-worker-<id>`) with isolated `home`, `appdata`, and `workspace` directories under `~/.config/zenith-router/acp/<id>/`, mode `0700`, rejecting symlinked or non-directory paths. Each worker runs with `HOME` (and `USERPROFILE`/`APPDATA` on Windows) set to its own folder, `GEMINI_HOME=<home>/.gemini`, and `AGY_ACP_FORCE_FILE_STORAGE=1`, so the Agy token stays in `<home>/.gemini/antigravity-acp/acp_token.json` of that account only. Zenith does not read tokens/keyrings, switch OS users, or claim isolation has been verified. A leftover `antigravity-acp-workers.json` from the earlier preview is ignored.
- A trusted server-side adapter maps the configured worker ID to a pre-provisioned local worker. The adapter must negotiate ACP v1 explicitly. Zenith sends chat prompts (text plus `image_url`/`input_image` data-URI images when the session advertises image support), supports non-streaming JSON and OpenAI-compatible SSE text deltas (bounded to 1 MiB), and bridges client tools through `<zenith_tool_call>` blocks. Non-data image URLs, audio, and files are rejected, and generation options are ignored. Filesystem, terminal, and permission requests are denied by the adapter. No quota-based retry or generic Zenith account/model/combo fallback is enabled; only the narrowly documented pre-dispatch worker selection below applies.
- Routing uses one **Sticky Active Account**. Every request goes only to the selected active account; there is no round-robin or per-request failover. Pre-dispatch errors are returned directly (`401 acp_active_account_needs_login`, `503 acp_active_account_unavailable`, or `404 model_not_found`). Prompt errors/disconnects are never replayed.
- **Auto-switch on limit** is opt-in and off by default. Enabling it requires explicit ToS-risk acknowledgement. Only a real limit response from a running turn can switch the sticky account, at most once per bucket/window; `/usage` probes do not switch, and the limited request is never replayed. Manual account activation remains available.
- Client cancellation uses ACP v1 `session/cancel` with the active `sessionId`. Token usage is recorded from ACP `usage_update`/prompt results (cache read/write tokens count toward input); when the agent reports none, Zenith falls back to estimates.
- **Session reuse**: a conversation identified by a client session key (header, body, or API key; anonymous transcripts are matched by message-prefix hash) reuses the account's isolated ACP session, so only the new messages are sent. Reuse is keyed by account, model, thinking level, and a hash of the system instructions; client system instructions are kept separate from Zenith metadata, and a mismatch invalidates the cached session and starts a new one.

The `/v1/chat/completions` ACP path is intercepted before generic HTTP routing so generic status-based account/model/combo fallback does not reinterpret ACP errors. Streaming emits deltas before `session/prompt` resolves, followed by a finish chunk and `[DONE]`; post-dispatch failures emit a generic SSE error frame and are never replayed. Abort during initialize/session setup prevents prompt dispatch. Abort/disconnect after dispatch sends `session/cancel` and closes the worker transport. Unsupported tools, generation options, and non-text message content fail with a 400 response rather than being silently dropped.

## Accounts and limits

- Adding an account is one action: **Add account via Agy**. No name is typed first. Zenith makes a random id and the isolated folders and starts the Google login. The account is listed only after the login was verified (ACP v1 `initialize` and `session/new`), under the first free default name (`Akun 1`, `Akun 2`, ...). A cancelled, expired, or failed first login removes the new folders again, so no half-created account is left. The name is only a label and can be renamed from the list (same rules: at most 40 characters, unique case-insensitively).
- A listed account whose token file is missing is `needs_login` and is not selected for requests until its login has been verified again with its **Login** button.
- Login state is read from the presence of a non-empty `acp_token.json` in the account folder. Zenith never reads the file contents.
- Removing an account deletes `acp_token.json` and `acp_business_token.json`, then the account folder, then the list entry. It is refused while a request or login uses the account.
- Quota is tracked per bucket (`gemini`, `claude_gpt`, and other upstream group slugs). A limit in one bucket does not block other buckets on the same account. A request to a limited bucket returns HTTP `429` with `error.code: acp_usage_limit`, `bucket`, ISO `reset_at`, and `Retry-After`; a stream emits the corresponding SSE error frame. The request that hit the limit is never replayed.

## Browser login MVP

The Antigravity ACP provider's **Add account via Agy** and per-account **Login** actions are a browser-only bootstrap for one account. The earlier HTTP/OAuth Antigravity provider no longer exists.

Login uses the official ACP server (`agy_acp_server`, or `agy_acp_server.par` as shipped in the Troupe registry; on Linux a `.par` binary is always started with the fixed argument `--uid=`). It runs with the account's isolated `HOME`/`GEMINI_HOME` and `AGY_ACP_FORCE_FILE_STORAGE=1`. Zenith sends `initialize` (protocol v1), then `authenticate` with `methodId: oauth-personal`; the server raises the Google authorization URL as a URL `elicitation` request. Zenith validates that it is an official `accounts.google.com` URL and shows it in the dashboard. The URL is taken from an elicitation, from stderr, or from a captured opener call (POSIX only: a private shim shadows `xdg-open`/`BROWSER` so the agent never opens a browser on the server host). The `redirect_uri` in it must be a strict loopback URL (`http`, `127.0.0.1`/`localhost`/`[::1]`, explicit port >= 1024, no query); otherwise the attempt fails closed (`login_callback_invalid`). Local browser: the browser reaches the agent's own listener and Zenith completes when `authenticate` returns. Remote browser: the redirect page fails to load; the user pastes the full failed URL, which must match the registered host, port, path and `state`, and Zenith replays it once (GET, literal loopback IP, no redirects, bounded time) to the agent's listener. A refused or unreachable listener leaves the attempt retryable until it expires. For an agent without a loopback redirect, a pasted value is only a confirmation and is never forwarded. **Windows fails closed**: ACP login is unavailable there (`login_unavailable`) because the browser shim is not implemented. After `authenticate` returns, Zenith verifies with `initialize` + `session/new` before listing the account. The `agy` CLI is not used. The `AGY_LOGIN_URL=` text line below applies only to the legacy CLI path and is kept for the URL parser.

```text
AGY_LOGIN_URL=https://accounts.google.com/o/oauth2/v2/auth?...
```

Zenith also accepts that same official URL when an Agy version prefixes it with human-readable text. Only `https://accounts.google.com/o/oauth2/v2/auth` (or `/o/oauth2/auth`) URLs with a query string are passed to the browser. URLs supplied by the browser are never accepted.

The dashboard starts the login with server-side fixed arguments and a minimal environment (plus the isolated `HOME`/`USERPROFILE` when provisioned), never browser-selected command, arguments, environment, or cwd. It relays only the short raw authorization code (not a redirect URL) to the original process stdin. Attempts are bound to the authenticated dashboard session, expire after two minutes, accept one submission, and are cleaned up on cancel, timeout, or process failure. A successful process exit is not sufficient: Zenith verifies ACP v1 `initialize` and `session/new` through the account's worker before marking the account ready (and, for a new account, listing it). Completion fails closed if the account was removed, the derived worker changed, or verification failed. Zenith never reads or persists Agy tokens, keyrings, email, or account output.

Automated tests use fake child processes and offline ACP fixtures only. Before relying on an account, complete one real browser login on a disposable Google account and confirm that `<home>/.gemini/antigravity-acp/acp_token.json` appears inside the account folder.

## Model catalog and selection

- Each account catalog is read from `session/new` (login, chat, Check Quota, or Refresh Models) and stored per account in `antigravity_acp_model_catalog`. Models are normalized to one entry per base model; thinking tiers are metadata, not separate advertised model ids. `/v1/models` reports supported tiers as `thinking_levels` and the default as `default_thinking_level`.
- Canonical requests use `agy-acp/<base>` with `reasoning_effort` (or `reasoning.effort`) to select a supported thinking level. Unsupported requested levels clamp downward only; effort for models with no thinking tiers is ignored. Legacy `agy-acp/<base>-low|medium|high|xhigh` suffixes remain accepted as deprecated aliases, but are absent from `/v1/models`; explicit effort takes precedence over a suffix.
- A request is checked against the active account catalog (unknown catalogs are checked on the live session). Before `session/prompt`, Zenith calls the relevant ACP model/thinking config. No default model is silently substituted; a missing model gives 404, a missing catalog 502, and prompt is not sent in those cases.
- In the dashboard ACP is shown under the OAuth/login group only; the provider stays `noAuth`/`free` in the registry and uses no OAuth flow.

### On-demand synchronization triggers

| Trigger | Model catalog | `/usage` quota probe |
|---|---|---|
| Verified login | Yes | Yes, once after account commit |
| Actual chat session | Yes, including learned thinking tiers | No; actual limit responses update quota passively |
| Check Quota button | Yes | Yes (sent only if the agent advertises the `usage` command) |
| Refresh Models button | Yes | No |
| Periodic quota scheduler | No | No (ACP excluded) |
| Manual bulk quota refresh | Active account only | Active account only (same `usage` guard) |

The latest `/usage` snapshot is persisted in settings (`antigravity_acp_quotas`) and shown after a restart. Automatic jobs never send `/usage`; only the buttons above do.

Check Quota is rate-limited in the dashboard to one action per account per 30 seconds.

## Local CLI wrapper (`agy-zenith`)

`agy-zenith` (also available via `zenith agy`) runs the local `agy` binary with an account's isolated `HOME`, `GEMINI_HOME`, and `AGY_ACP_FORCE_FILE_TOKEN_STORAGE=1`, without going through the OpenAI HTTP bridge:

- `agy-zenith --list-accounts` lists configured accounts with 1-based indexes (`1.`, `2.`, ...), active marker (`*`), id, name, email, enabled state, and profile status.
- Account selection accepts `--<N>` (1-based index from `--list-accounts`, e.g. `--1`) or `--account` / `--zenith-account` (`id`, `email`, or `name`). When omitted, the active account is used.
- `--dangerously-skip-permissions` is injected by default before passthrough arguments unless `--dangerously-skip-permissions`, `--mode`, `--help`/`-h`, or `--version`/`-v` is already present before `--`.
