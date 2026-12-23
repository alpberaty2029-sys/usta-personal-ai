# Usage tracking design

## What is measured (verified against OpenAI's official API definition)

Checked on 2026-12-16 against OpenAI's OpenAPI spec (`openai/openai-openapi`, commit `ec0d6ee`)
and the official Node SDK (`openai` 7.76.0).

| Source                                          | Field used                                                                         | Notes                                                                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responses API, streamed (chat)                  | `response.usage` on `response.completed`, `response.incomplete`, `response.failed` | `usage` may be `null`                                                                                                                                                 |
| Responses API, JSON (memory)                    | `usage`                                                                            |                                                                                                                                                                       |
| `usage.input_tokens`                            | input tokens                                                                       | Includes cached and cache-write tokens                                                                                                                                |
| `usage.input_tokens_details.cached_tokens`      | cached input tokens                                                                | Part of input tokens                                                                                                                                                  |
| `usage.input_tokens_details.cache_write_tokens` | cache-write tokens                                                                 | Part of input tokens                                                                                                                                                  |
| `usage.output_tokens`                           | output tokens                                                                      |                                                                                                                                                                       |
| `usage.output_tokens_details.reasoning_tokens`  | reasoning tokens                                                                   | Part of output tokens                                                                                                                                                 |
| `usage.total_tokens`                            | total tokens                                                                       |                                                                                                                                                                       |
| Speech (`/v1/audio/speech`, audio format)       | characters sent                                                                    | OpenAI only returns token usage with `stream_format: "sse"`; the app plays audio directly, so characters are recorded, matching how OpenAI's Usage API reports speech |

Rules:

- A value OpenAI did not report is stored as `NULL` and shown as missing, never estimated.
- A reply stopped before OpenAI reported usage is stored as `cancelled` with no token counts.
- Image and PDF tokens are included in `input_tokens`; OpenAI does not report them separately,
  so the dashboard shows attachment counts, not a made-up token split.
- Recording happens on the server after the response, through the owner's own session
  (row-level security). It has a 3-second limit and never throws, so it cannot affect replies.
- Requests that OpenAI rejected before generating anything (HTTP errors) are not recorded.

## Dollar amounts

`VERIFIED_MODEL_PRICES` in `src/lib/usage.ts` is intentionally empty. No dollar figure is
shown until a price is copied from OpenAI's official pricing page with its source and date.
`estimateCost` returns `null` for any model without a verified price, and also when a request
used cache-write tokens and no verified cache-write rate exists.

## Budget

The monthly limit is in tokens (UTC calendar month), because dollar amounts are not available.
It only warns: at 80% a warning, at 100% a "limit reached" notice. It never blocks a request
and never changes the selected model.

## Official billing for this project only

Implemented in `src/lib/openai-billing.server.ts` and the owner-only route `/api/billing`.
Verified against OpenAI's OpenAPI spec (`openai/openai-openapi`, commit `ec0d6ee`).

Configuration (server secrets only):

- `OPENAI_ADMIN_KEY`: an OpenAI Admin key that can read usage and costs.
- `OPENAI_PROJECT_ID`: the Usta app's project (`proj_…`), the one that owns `OPENAI_API_KEY`.

How a refresh works:

1. The owner check runs on every request, before any cached data is returned.
2. If either secret is missing or the project ID is not `proj_…`, no OpenAI request is made.
3. `GET /v1/organization/projects/{project_id}` with the Admin key. The Admin API only returns
   projects in the key's own organization, so success proves the project belongs to it. The
   returned `id` must match and the project must not be archived.
4. `GET /v1/organization/costs` and `GET /v1/organization/usage/completions` for the dashboard
   window (the longer of 30 days or this month, UTC), with `project_ids=<project>`,
   `group_by=project_id` (plus `line_item` or `model`) and `bucket_width=1d`, following
   `next_page` up to 5 pages.
5. Fail closed: if any result is not tagged with the configured project, nothing is shown
   (`scope_unverified`). Malformed data or mixed currencies are also refused.
6. Only aggregates are returned (daily cost per line item, daily official tokens per model,
   the currency and the project's display name). Never the key, the project ID or raw responses.
   OpenAI error bodies are discarded unread and nothing is logged.
7. Results are cached on the server for 10 minutes (1 minute for errors); each OpenAI call has a
   10-second timeout.

| Status              | Meaning                                                        |
| ------------------- | -------------------------------------------------------------- |
| `connected`         | Actual costs shown                                             |
| `not_configured`    | A secret is missing or invalid; no request was made            |
| `permission_denied` | OpenAI returned 401/403 for the Admin key                      |
| `project_not_found` | The project is not in the Admin key's organization             |
| `project_archived`  | The project is archived                                        |
| `scope_unverified`  | The response could not be confirmed to cover only this project |
| `rate_limited`      | OpenAI returned 429                                            |
| `unavailable`       | Network error, timeout, 5xx or malformed data                  |

Actual costs and Usta's tracked tokens are shown in separate, labelled sections. OpenAI can take
a few hours to report costs, and days are in UTC. The monthly budget is still in tracked tokens.
