# Facts generation and operating costs

For a new OpenAI configuration, select `gpt-6-luna` in Admin → AI Facts. It is the recommended model for this short text task. Previously saved model IDs stay visible even when they are outside the current picker. Custom prompts, credentials, and explicitly saved token caps are preserved.

## API-provider reasoning and output limits

GPT-6 Luna and GPT-6.1 Terra use `none` reasoning by default. GPT-6.2 Sol, GPT-6.2 Astra, GPT-6.1 Sol, and GPT-6 Astra start at `low`. The original GPT-5 request path remains usable by the comparison script with `minimal` reasoning. Supported reasoning models use strict structured output, converted back to the existing `facts: string[]` response.

Recommended starting ceilings are 2048 tokens for GPT-6 Luna, GPT-6.1 Terra, GPT-5.6, and GPT-5.5, and 8192 for the Sol and Astra models in the GPT-6 family and original GPT-5 comparison calls. Other API providers use 1024. Model switches carry a recommended ceiling forward only if the old ceiling still matched its recommendation. Use **Use recommended** to reset a custom budget.

An output ceiling is not a target, and OpenAI completion limits include hidden reasoning tokens. A GPT-5 request can therefore exhaust 4096 tokens before emitting useful facts. Lowering reasoning effort is often more useful than continually raising the ceiling. At the lowest effort, errors instead suggest fewer/shorter facts or a larger ceiling. These defaults are starting points, not a guarantee of quality or token use.

The API controls offer compatible reasoning settings through `xhigh` with the installed SDK.

## Catalog and configuration migration

The API and both subscription pickers offer GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.2 Astra, GPT-6.1 Sol, and GPT-6 Astra. The API picker also offers GPT-5.5. Subscription research checks model availability for the connected account before starting. Check the [OpenAI API model catalog](https://developers.openai.com/api/docs/models) and [Codex model catalog](https://learn.chatgpt.com/docs/models) for availability.

The existing API migration maps `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-4.1`, `gpt-4o`, `gpt-4o-mini`, `gpt-5.4`, and `gpt-5.4-mini` to GPT-5.6 Luna. The `gpt-5.6` alias resolves to GPT-5.6 Sol. Other saved model IDs retain their configured values. Select a current model if your account no longer offers the saved one.

This is an application catalog/cost decision, not a claim that all of those models retired from the OpenAI API. In particular, the documented GPT-5.4 retirement applies to Codex with ChatGPT sign-in; API-key access is a separate availability boundary.

## Request and cache ownership

- The client keeps a 500 ms track-change debounce and rejects stale responses. It aborts obsolete browser requests and no longer maintains its own persistent facts cache.
- One server cache serves every display. Matching concurrent misses share a single model request and a single stored result.
- Persistent cache identity includes normalized artist/album/title and generation-affecting settings: provider, model, prompt, count, output ceiling, effective reasoning, and the local endpoint only when using a local model. Display rotation and API keys do not invalidate successful facts.
- In-flight work additionally separates credential identities, so changing an API key does not join a pending request made with the old key. Raw keys are never persisted or logged in cache identity.
- Shared provider work finishes and caches a successful result when one browser disconnects; it may still be useful to another display. Browser cancellation is not presented as cancellation of a billed model request.
- Cache entries expire after 72 hours, are capped at 1000, and are written asynchronously using atomic replacement. Old entries without generation-configuration provenance are discarded once on upgrade. This can cause an initial regeneration, while valid saved configuration is preserved.
- API-provider calls have a two-minute deadline and zero automatic retries. There is no automatic larger-model fallback. Failed, empty, refused, or explicitly truncated results are not cached. In Admin Test, **Get Facts** uses the normal cache-aware path; **Generate Fresh Facts** (or **Research Again** for Codex) explicitly bypasses it. Use the fresh action when validating changed API credentials, since a cache hit does not exercise an API request.

Only an exact match of the old default prompt migrates to the shorter default. Custom prompts remain unchanged. Track fields must be nonempty strings of at most 500 characters; configuration is validated at the server boundary before generating or persisting it.

## Opt-in live comparison

The evaluation script uses the production OpenAI request builder and parser. By default it is a dry run and makes no network calls:

```sh
pnpm eval:facts
```

With `OPENAI_API_KEY` already set, explicitly opt in to billed calls:

```sh
pnpm eval:facts --run --output /tmp/luna-facts-evaluation.json
```

This compares Luna `none` and `low` on three public examples, including quoted titles and Portuguese output. Each request is capped at 2048 output tokens, with no retries. The report records latency, finish reason, API token usage, facts, and structural validity. It stops on authentication, model-access, or quota/rate-limit errors and never logs the key or raw SDK errors.

To check the reported original GPT-5 Mini case at 4096 tokens:

```sh
pnpm eval:facts --run --model gpt-5-mini --efforts minimal --limit 1 --max-output-tokens 4096 --output /tmp/gpt5-mini-facts-evaluation.json
```

Review the saved facts and language manually. Schema/count checks do not prove factual accuracy. Availability and usage depend on the authenticated account; mocked tests do not prove live model support.

The [recorded live smoke results](evaluations/2026-09-06-facts-luna.md) show the initial none/low comparison and the 4096-token GPT-5 Mini regression check.

## Direct ChatGPT subscription

Use the [OpenAI subscription setup](openai-subscription.md) in the standard build. The provider handles browser authorization and token refresh on the server, streams text facts through the connected account, and scopes cached facts to that connection. Source-backed research is available through the optional Codex provider below.

## ChatGPT subscription research with Codex

Use the optional [device-code integration](codex-device-login.md), then select **ChatGPT (Codex)** in AI Facts. This provider uses hosted web search and low reasoning with the selected account-accessible model. Account controls, settings, and fresh research tests use the existing Admin access model. Approval, token storage, and refresh are handled by Codex.

The first track can trigger a larger reusable album research pool. Subsequent tracks select eligible artist/album facts locally, with track facts restricted to their exact matching title. Identical album misses share a job even across different tracks and displays. Research lasts 30 days and selected track results 72 hours, bounded separately and persisted atomically. A forced refresh replaces the album pool and invalidates stale sibling selections using a content revision, including when timestamps coincide.

The default five display facts still use a target pool of fifteen researched facts. To reduce fresh-research round trips without reducing that pool, the prompt asks Codex to open independent source pages concurrently within one orchestration call, while keeping one explicit URL per web call. The actual-runtime offline verifier confirms that two such page calls overlap and retain both source references. This is a concurrency check, not a live latency benchmark.

Responses retain `facts: string[]` and optionally add aligned `sources: {url,title}[][]` and `research` metrics. The metrics distinguish track cache, album cache, and fresh research; report web-search/page-open actions and latency; and include cumulative model input/output tokens when Codex reports them. A multi-job total is omitted if any contributing job's usage is unknown. Hosted-search usage may be separate from reported model tokens; these values are not a billing estimate.

Source URLs must match the runtime's observed page-open events. This records attribution and attempted retrieval, not independent claim verification. Inspect sources when evaluating accuracy. Current metadata lacks canonical album/recording IDs; ambiguous editions and compilation artists remain a limitation. The cache namespace belongs to the managed account connection, uses hashed account identity, and is invalidated on account changes/logout. Generation fails closed if Codex cannot report an identity for safe cache isolation.

API providers retain their original authentication, cache, prompts, and output limits. There is no silent fallback from subscription research to metered API-key generation.

## Offline Codex runtime verification

After building and installing the pinned Codex binary, this check exercises actual thread/turn handling, web-tool events, source parsing, restricted tool inventory, and cumulative usage with all provider traffic on loopback:

```sh
pnpm build
node packages/server/scripts/verifyCodexResearch.mjs
```

Account/model metadata and provider responses are mocked; no existing credentials, public web request, or billed model call is used. The optional Docker target runs the same check. This does not verify a real account's entitlement, refresh lifecycle, or source accuracy.

## Official references

- [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)
- [Original GPT-5 reasoning](https://developers.openai.com/api/docs/models/gpt-5)
- [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
