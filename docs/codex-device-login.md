# Connect a ChatGPT subscription

This optional integration connects a ChatGPT account to the server and provides the **ChatGPT (Codex)** facts provider. It researches web sources, saves attributed artist/album facts, and reuses them across tracks. API-key providers remain independently selectable, with no automatic billing fallback.

Choose browser OAuth for a native installation you administer from the same machine. Choose a device code for Docker, NAS, or remote installations. Codex manages the connection and credential refresh in either mode.

## Docker setup

Build the optional `codex` target to use the pinned official `@openai/codex@0.173.0` runtime. Its npm package selects the Linux musl binary for amd64 or arm64.

From this repository checkout, start with the override:

```sh
docker compose -f docker-compose.yml -f docker-compose.codex.yml up -d --build
```

Account controls, provider settings, and research tests use the app's existing Admin access model, just like API-key settings. There is no separate Codex administrator token or unlock step.

If using a reverse proxy, preserve the browser's original `Host` header (including a non-default port). Account endpoints check browser origins against it. The development proxy preserves this header for account routes.

The override persists credentials in the dedicated `codex-account` volume. Keep this volume private and writable so Codex can refresh its managed credentials. Logging out clears the managed login; removing the volume loses the saved connection. Do not copy your desktop Codex credential directory into it.

## Local or existing deployments

Install Codex 0.173.0 on the server for the current model catalog, then configure these environment variables before starting the app:

| Variable | Meaning |
| --- | --- |
| `CODEX_ENABLED=true` | Make account connection and the Codex provider available. Defaults to disabled. |
| `CODEX_BINARY` | Optional trusted executable path; defaults to `codex` on the server's PATH. |
| `CODEX_ACCOUNT_DIR` | Optional private persistent directory; defaults to `DATA_DIR/codex-account` (`./config/codex-account` without DATA_DIR). |

Only trusted deployment configuration selects the executable or credential path. The child process receives an isolated home and a restricted environment; it does not inherit the application's OpenAI API key or your desktop authentication.

Default local credential directories are excluded from git and Docker build contexts. If you override `CODEX_ACCOUNT_DIR`, choose a private location outside the checkout and Docker build context.

## Sign in

Open `/admin`, select **AI Facts**, and find **ChatGPT account**.

### Browser OAuth

1. Select **Sign in with browser**, then **Continue sign-in with ChatGPT**.
2. Finish sign-in on OpenAI's page. Codex receives the OAuth callback on its local loopback listener, and the account panel updates automatically.

Open the authorization link in a browser on the machine running the native Codex process. Use a device code if the browser cannot reach that process's loopback listener. See the [Codex App Server browser flow](https://learn.chatgpt.com/docs/app-server#3-log-in-with-chatgpt-browser-flow).

### Device code

1. Select **Connect with a device code** and open the OpenAI verification link on your phone or computer.
2. Enter the displayed code on OpenAI's page and finish sign-in. The account panel updates automatically.

If device-code login is unavailable, enable it in your ChatGPT security settings or ask your workspace administrator to enable it. OpenAI documents this requirement in its [headless authentication guide](https://learn.chatgpt.com/docs/auth#login-on-headless-devices).

### Use the subscription for facts

1. Select **ChatGPT (Codex)** as the AI provider, choose a model (Luna is the default), and save.
2. Open **Test** and choose **Get Facts**. It uses the normal cache-aware display path and reports cache status, source links, search/page-open counts, and elapsed time. Choose **Research Again** when you want fresh research.

An attempt has a local ten-minute deadline. OpenAI may expire a device code earlier. Use **Cancel connection** to start a new attempt or switch methods. Return to AI Facts to see the current state if you leave the Admin page during login. **Sign out** ends the saved connection and cancels its active research.

## Research and reuse

The provider uses low reasoning, validates the exact selected model against the connected account's catalog, and performs one research job at a time with a bounded queue. It applies a three-minute whole-operation deadline and local response-size limits. There is no hard model output-token cap. Saved API-provider caps and credentials remain independent.

Independent source pages are requested concurrently once their URLs are known, using separate single-page calls so attribution remains observable. The fact-pool size is unchanged. This can reduce sequential web waits, but fresh-research latency still depends on the model and sources; a cached retrieval is a different measurement from a fresh run.

Historical research is cached for 30 days, with up to 500 records. Selected track results are cached for 72 hours, with up to 1,000 records; combined serialized entries are capped at 16 MiB. Different tracks on an album share the same research job and reuse artist/album facts. Track-specific facts are used only for their matching title. Forced research refreshes the album pool, and sibling track selections are refreshed from that pool without another model call. Cache contents survive ordinary server restarts.

Facts retain source links through the cache and all three facts layouts. Links must match observed public-HTTPS page-open events. This is source attribution, not independent proof that every claim is supported. Ambiguous album editions and compilation artists remain a limitation of the current artist/album/title metadata.

## Account API and validation

`GET /api/codex/capabilities` exposes only enablement flags. Account status and login/cancel/logout endpoints return uncacheable responses and reject foreign browser origins. OAuth credentials stay in the server's private storage; they are never sent to display WebSockets or persisted in browser storage.

The backend exposes account and research operations through stdio App Server. Research uses ephemeral isolated threads, private homes, empty runtime workspaces, disabled agents/skills, and the restricted hosted-web tool configuration. Browser sign-in links must use OpenAI's HTTPS authorization endpoint with a loopback callback. Device verification links must match the documented OpenAI HTTPS endpoint.

Automated fixtures verify the login/research lifecycle, authorization, stale responses, cache reuse, and UI states. The optional runtime CI runs a complete offline research check with the real Codex binary on both architectures. Real account approval, token refresh over time, quota/model entitlement, public source retrieval, and restart persistence with a real account still require a live integration check; mocked success does not prove them.

A local smoke check with the actual Codex 0.153.4 binary verified initialization, signed-out account status from an empty isolated home, and terminal process shutdown. It requested no login or generation and accessed no existing credentials.

A second isolated check successfully issued and cancelled a real OpenAI device code without approving an account or requesting generation. The runtime created private SQLite state/log files; a literal scan of the files present during that attempt found no copy of the device code. The temporary profile was removed afterward. This is evidence for that specific attempt, not a guarantee about every runtime log path or authenticated-account event; keep the entire persistent volume private.

The [research design](plans/2026-09-06-codex-web-facts.md) and [protocol findings](facts-openai-signin.md) record the implementation decisions. Connecting an account does not select the provider automatically; explicitly save the provider choice to change how facts are generated.
