# Split Worker HTTP API

This document describes every HTTP route served by the Split Cloudflare Worker ([`worker/src/index.ts`](../worker/src/index.ts) and its route modules). The iOS app, web client, CLI, MCP clients, and Finance (Ledgerly) integration all talk to this API.

- [Base URLs and runtime](#base-urls-and-runtime)
- [Authentication and token scopes](#authentication-and-token-scopes)
- [Request, response, and error conventions](#request-response-and-error-conventions)
- [Shared data shapes](#shared-data-shapes)
- [Public and email-link routes](#public-and-email-link-routes)
- [Snapshot and profile](#snapshot-and-profile)
- [Groups, settings, and imports](#groups-settings-and-imports)
- [Members, invitations, and join](#members-invitations-and-join)
- [People, friends, and invitation inbox](#people-friends-and-invitation-inbox)
- [Entries, settlements, refunds, and pending](#entries-settlements-refunds-and-pending)
- [Handled expenses and outside payments](#handled-expenses-and-outside-payments)
- [Expense disputes](#expense-disputes)
- [Combining expenses](#combining-expenses)
- [Receipts, itemized claims, and receipt inbox](#receipts-itemized-claims-and-receipt-inbox)
- [Social (comments and likes)](#social-comments-and-likes)
- [Device authorization and token management](#device-authorization-and-token-management)
- [CLI and MCP](#cli-and-mcp)
- [Finance integration](#finance-integration)

---

## Base URLs and runtime

- **API origin (`APP_URL`):** `https://split-api.yoinklabs.dev`
- **Web origin (`WEB_URL`):** `https://split.yoinklabs.dev`
- **Local dev:** `http://localhost:8787` via `wrangler dev --local` (see the [README](../README.md#local-development))

The Worker serves both the API and the static web bundle (`web/dist`), running the Worker first for `/v1/*`, `/mcp`, `/health`, `/device`, `/join/*`, `/email/*`, and `/.well-known/*`. A 15-minute cron trigger (`*/15 * * * *`) also runs in the same Worker to generate due recurring expenses and deliver batched activity email digests.

---

## Authentication and token scopes

Authenticated routes expect an `Authorization: Bearer <token>` header. Missing headers fail with `401` (`Sign in to sync your expenses.`). Every route enforces its required token type and, for group or entry resources, verifies membership in D1.

| Credential | Format / verification | Allowed routes | Rejection on wrong route |
| --- | --- | --- | --- |
| **None (Public)** | No `Authorization` header required | `/health`, `/.well-known/apple-app-site-association`, `GET /join/:code`, `GET /device`, `POST /v1/device/start`, `POST /v1/device/poll` | `401` on authenticated routes |
| **Email link token** | HMAC-SHA256 signed query parameter `t` (`EMAIL_SIGNING_SECRET` or derived from `CLERK_SECRET_KEY`) | `GET` / `POST` `/email/unsubscribe`, `/email/preferences` | `400` HTML error page if invalid; `503` if signing secret is unset |
| **Clerk session JWT** | RS256 JWT verified against `https://clerk.yoinklabs.dev/.well-known/jwks.json` (`iss = CLERK_ISSUER`, required claims `exp`, `sub`, `iat`; optional `azp` must match `WEB_URL`, `com.yoinklabs.split`, `https://yoinklabs.dev`, or `https://www.yoinklabs.dev`) | All standard `/v1/*` ledger, profile, social, people, receipt, and device-management routes (`/v1/device/status`, `/v1/device/tokens`, `/v1/device/revoke`, `/v1/device/review`, `/v1/device/approve`) | `401` if invalid/expired; `403` on `/v1/cli` and `/mcp`; `404` on `/v1/device/logout` and `/v1/integrations/finance/*` |
| **Local CLI device token** | `spl_*` token minted via device pairing (`scope: "cli"`, `is_remote: 0`), matched by SHA-256 hash in `cli_tokens` (`revoked_at IS NULL`) | `GET /v1/device/status`, `POST /v1/device/logout`, `POST /v1/cli`, `POST /mcp` | `401` if unknown/revoked; `403` on `/v1/device/*` management routes and direct `/v1/*` ledger routes |
| **Remote MCP token** | `spl_*` token minted via `POST /v1/device/tokens` (`scope: "cli"`, `is_remote: 1`) | `GET /v1/device/status`, `POST /v1/device/logout`, `POST /mcp` | `401` if unknown/revoked; `403` on `POST /v1/cli`, `/v1/device/*` management routes, and direct `/v1/*` ledger routes |
| **Finance token** | `sfi_*` token minted via device pairing with `scope: "finance"` and optional `capabilities: ["charges:write"]` | `GET /v1/device/status`, `POST /v1/device/logout`, `/v1/integrations/finance/*` (`POST .../charge` requires `charges:write`) | `401` if unknown/revoked; `403` on all other routes or write calls without `charges:write` |

**Membership checks and side effects**

- **Archived vs. active members:** Read-only endpoints (snapshot, comments, likes, receipt image downloads, charged-amount history) allow archived members (`removed_at IS NOT NULL`). Almost all write endpoints, as well as history, disputes, member claims, and invites, require an **active** membership (`removed_at IS NULL`).
- **Identity refresh:** `GET /v1/snapshot`, `POST /v1/join`, and `GET /v1/invitations` (Clerk auth) refresh the caller's verified profile from Clerk (at most once every 5 minutes unless unclaimed placeholders match their email) and automatically claim or alias placeholders carrying their verified primary email.
- **Device `last_used`:** Authenticated device-token requests update `cli_tokens.last_used` at most once per 60 seconds.

---

## Request, response, and error conventions

- **JSON requests:** Routes that read a JSON body require `Content-Type: application/json` (`415` otherwise) and a top-level JSON object (`422 Invalid JSON.` otherwise). The default body size limit is `32,768` bytes (`413 Request too large.` when exceeded); endpoints with larger limits note them below.
- **Response headers:** All JSON responses set `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Receipt image responses return `Content-Type: image/jpeg` with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- **Optional audit `reason`:** Any non-`GET`/`HEAD` request handled by the core ledger router (everything under `/v1/*` except `/v1/device/*`, `/v1/cli`, `/v1/integrations/finance/*`, and `/dispute`) may include a top-level `reason` string (up to 500 characters) recorded in `change_history`. Non-strings or values over 500 characters fail with `422`.
- **Error shape:** Every JSON error returns `{ "error": "<human-readable message>" }`. Finance `POST .../charge` and missing-capability errors also include a machine-readable `code` field: `{ "error": "...", "code": "..." }`.

### Common HTTP status codes

| Status | Meaning |
| --- | --- |
| `400` | Malformed request input or invalid signed email link / device token format |
| `401` | Missing, expired, invalid, or revoked bearer credential |
| `403` | Token lacks scope/capability, or caller lacks group membership / active status / author / payer / creator role |
| `404` | Unknown route, missing resource, or resource outside the caller's visible groups |
| `405` | Unsupported HTTP method on method-restricted routes (`/v1/groups/:groupID/history`, `/v1/cli`, `/mcp`) |
| `409` | Optimistic-concurrency conflict (`original` / `revision` mismatch), duplicate ID with different payload, state precondition failure (e.g., open dispute, combined expense, already resolved), or capacity limit reached |
| `410` | Device login code expired or already exchanged |
| `413` | Request body exceeded the route's byte limit |
| `415` | Missing `application/json` `Content-Type` header on a JSON endpoint |
| `422` | Schema or domain validation error (`InputError`) |
| `429` | Rate limit reached (device start, friend requests, direct invites, or email sends) |
| `500` | Unexpected server failure (`{ "error": "Could not save this change. Please retry." }`) |
| `502` / `503` | Upstream Clerk or Resend failure, or unconfigured email secrets |

### Beta capacity limits (enforced with `409`)

- Up to **50** non-aliased members per group
- Up to **100** groups per account
- Up to **5,000** live (non-deleted) entries per account in `GET /v1/snapshot` and Splitwise import
- Up to **4** receipt photos per expense (each base64-encoded JPEG at most **240 KiB**)
- Up to **50** unpaired receipts in a group's receipt inbox
- Up to **100 MiB** of total receipt image bytes across the service

---

## Shared data shapes

- **IDs (`validID`):** Strings matching `/^[a-zA-Z0-9_-]{8,80}$/` (UUIDs or client-generated IDs). Invite and friend-request IDs are 64-character lowercase hex SHA-256 digests (`/^[a-f0-9]{64}$/`). Combined receipt IDs can be up to 321 characters (`hex(entryID)-hex(receiptID)`).
- **Money:** Positive integers in minor units (two decimal places for every currency, e.g. `1250` = `12.50`), from `1` up to `100_000_000_000`. Supported currency codes are the 161 ISO codes in [`cli/lib/currencies.mjs`](../cli/lib/currencies.mjs). Never send floating-point amounts.
- **Dates:** Calendar days use `YYYY-MM-DD`; timestamps use ISO 8601 strings (`createdAt`).

### `Entry`

Used in `POST /v1/entries`, `POST /v1/settlements`, `POST /v1/entries/:id/edit`, `POST /v1/entries/:id/edit-preview`, `POST /v1/entries/:id/resolve`, and `GET /v1/snapshot`.

```json
{
  "id": "entry-dinner-01",
  "groupID": "group-lisbon-01",
  "title": "Dinner at Taberna",
  "amount": 4800,
  "currency": "EUR",
  "paidBy": "seat-alex-01",
  "splits": [
    { "memberID": "seat-alex-01", "amount": 2400 },
    { "memberID": "seat-maya-01", "amount": 2400 }
  ],
  "kind": "expense",
  "splitMode": "equal",
  "createdAt": "2026-11-18T20:15:00Z",
  "category": "Dining",
  "notes": "Shared tapas"
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `id`, `groupID` | Yes | `validID` |
| `title` | Yes | Non-empty string, 1–120 chars |
| `amount` | Yes | Integer `1..100_000_000_000` |
| `currency` | Yes | One of the 161 supported currency codes |
| `paidBy` | Yes | Member ID in `groupID` (for `refund`, the member who received the refund) |
| `splits` | Yes | Array of `{ memberID, amount, nights?, stay?: { start, end } }`; non-negative integers summing exactly to `amount`; unique `memberID`s. Settlements must have exactly 1 split whose `memberID !== paidBy`. |
| `kind` | Yes | `"expense"`, `"settlement"`, or `"refund"` |
| `splitMode` | Yes | `"equal"`, `"exact"`, `"percent"`, `"shares"`, `"adjustment"`, or `"nights"` (`nights` is persisted canonically as `"shares"` with `nights`/`stay` fields) |
| `createdAt` | Yes | Valid ISO 8601 date-time string |
| `payers` | No | 1–50 `{ memberID, amount }` items summing to `amount`, including `paidBy` (forbidden on `refund`; single payer matching `paidBy` on `settlement`) |
| `category` | No | 1–120 chars (forbidden on `settlement`) |
| `notes` | No | 1–2,000 chars |
| `exchange` | No | `{ target, rateE8, date, source, statementAmount? }`: `target !== currency`, integer `rateE8` in `1..1e15`, `date` `YYYY-MM-DD`, `source` in `"Manual" \| "BCRA" \| "Frankfurter" \| "Frankfurter blended" \| "Trip" \| "Statement"`. `source: "Statement"` requires `statementAmount` (`1..1e11`). |
| `bill` | No | Expense + `splitMode: "exact"` only. `{ items: [{ id, title (1–100), amount, memberIDs (≤50), shares?: Record<memberID, 1..100000>, roundingSeats?, roundingWeights? }] (1–50), tax, tip, closed }`. Sum of items + `tax` + `tip` must equal `amount`, and `splits` must match the itemized allocation. |
| `handled` | No | Boolean, `expense` only (cannot be combined with `pending: true`) |
| `pending`, `pendingNote` | No | `pending` boolean (`expense` or `refund`); `pendingNote` up to 500 chars (requires `pending: true`) |
| `refundOf`, `refundItems` | No | `refund` only. `refundOf` links an original expense ID; `refundItems` lists 1–50 unique item IDs from that expense's `bill`. |
| `phase` | No | `"pre"`, `"during"`, or `"post"` (expenses in `trip` groups only) |
| `spread`, `nightPrices` | No | `spread: { start, end }` (`YYYY-MM-DD`, 1–366 days, `expense` only); `nightPrices: Record<YYYY-MM-DD, number>` covering each booked night and summing to `amount` |

In `GET /v1/snapshot`, stored entries also include server-computed metadata: `recurrence` (`string | null`), `receiptIDs` (`string[]`), `editable` (`boolean`), `commentCount`, `likeCount`, `likedByMe`, and optionally `combinedCount`, `receiptProcessed: true`, `handledAmounts`, `handledBaseline`, `paymentStatus` (`"pending" | "approved" | "declined" | "cancelled" | "settled"`), `reportedAt`, and `reporterMemberID`.

### `PaymentMethod`

```json
{ "platform": "Venmo", "handle": "maya-r", "preferred": true }
```

Array of up to 20 objects: `platform` (1–60 chars, single line), `handle` (1–500 chars, single line), optional `preferred: true` (at most one per array).

### `HandledAmount`

```json
{ "debtor": "seat-maya-01", "creditor": "seat-alex-01", "currency": "USD", "amount": 2000 }
```

---

## Public and email-link routes

| Method & Path | Auth | Request | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /health` | None | — | `200` `{ "service": "split-api", "status": "ok" }` | — |
| `GET /.well-known/apple-app-site-association` | None | — | `200` Apple Universal Links JSON for `/join/*` | — |
| `GET /join/:code` | None | `:code` is a 12-char code (`[A-HJ-NP-Z2-9]{12}`) or 72-char legacy token | `200` `text/html` invitation landing page (web link, `com.yoinklabs.split://` deep link, TestFlight, manual code instructions) | `401` if path does not match code regex (falls through to auth) |
| `GET /device` | None | — | `200` `text/html` instructions for pairing a CLI computer | — |
| `GET /email/unsubscribe` | Signed token `t` | Query: `t` (required), `k` (email kind), `all=1` | `200` `text/html` confirmation page (safe against link-scanner prefetch) | `400` invalid token (HTML), `503` email links unavailable |
| `POST /email/unsubscribe` | Signed token `t` | Query: `t`, `k`, `all=1` (supports RFC 8058 one-click unsubscribe) | `200` `text/html` unsubscribed confirmation with Undo button | `400` invalid token (HTML), `503` |
| `GET /email/preferences` | Signed token `t` | Query: `t` (required) | `200` `text/html` email preferences page | `400` invalid token (HTML), `503` |
| `POST /email/preferences` | Signed token `t` | Query: `t`, plus optional `undo=<kind>` or `toggle=<kind>` | `200` `text/html` updated preferences page | `400` invalid token (HTML), `503` |

---

## Snapshot and profile

All routes in this section require a **Clerk session JWT**.

| Method & Path | Auth | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/snapshot` | Clerk JWT | — (triggers `refreshIdentity`) | `200` `{ userID, disputes?, paymentMethods, sharePaymentWithFriends, settlementRequests, invitationCount, discoverable, avatarURL?, groups, entries }` | `409` (>100 groups or >5,000 live entries) |
| `POST /v1/profile/avatar` | Clerk JWT | `{ avatarURL: string \| null }` (`null`/`""` resets; otherwise `preset:[a-z0-9-]{2,32}`, `https://...` ≤500 chars, or `data:image/(jpeg\|png\|webp);base64,...` ≤180,000 base64 chars; max body `200,000` B) | `200` `{ ok: true, avatarURL }` | `413`, `422` |
| `POST /v1/profile/payment-methods` | Clerk JWT | `{ methods: PaymentMethod[], shareWithFriends?: boolean }` (max body `65,536` B) | `200` `{ ok: true }` | `413`, `422` |
| `GET /v1/profile/discoverable` | Clerk JWT | — | `200` `{ discoverable: boolean }` (defaults to `true`) | `401` |
| `POST /v1/profile/discoverable` | Clerk JWT | `{ discoverable: boolean }` | `200` `{ discoverable: boolean }` | `422` |
| `GET /v1/email-preferences` | Clerk JWT | — | `200` `{ preferences: Record<"all" \| EmailKind, boolean>, labels: Record<EmailKind, string> }` | `401` |
| `POST /v1/email-preferences` | Clerk JWT | Partial map of `"all"` or `EmailKind` → `boolean` (top-level or wrapped in `{ preferences: { ... } }`, at least 1 key) | `200` `{ preferences, labels }` | `422` |

`EmailKind` values: `invites`, `expenses`, `payments`, `settleRequests`, `credits`, `pendingResolved`, `receiptStatus`, `disputes`, `handledReports`.

**Example `GET /v1/snapshot` group item shape:**

```json
{
  "id": "group-lisbon-01",
  "name": "Lisbon Trip",
  "kind": "trip",
  "currency": "USD",
  "canDelete": true,
  "isCreator": true,
  "simplify": true,
  "archived": false,
  "startDate": "2026-11-12",
  "endDate": "2026-11-18",
  "createdAt": "2026-11-10T12:00:00.000Z",
  "defaultWeights": { "seat-alex-01": 1, "seat-maya-01": 1 },
  "categories": [{ "path": "Dining", "archived": false }],
  "tripRates": { "EUR": 110000000 },
  "members": [
    {
      "id": "seat-alex-01",
      "groupID": "group-lisbon-01",
      "userID": "user_2abc",
      "name": "Alex",
      "payment": { "venmo": "alex-p" },
      "paymentMethods": [{ "platform": "venmo", "handle": "alex-p" }],
      "avatarURL": "preset:forest"
    }
  ]
}
```

For the caller's own seat, `paymentOverride` is included when a group-specific payment profile exists. Archived seats carry `removed: true` and empty payment methods. `settlementRequests` contains the subset of `entries` with `paymentStatus === "pending"` in groups where the caller is active.

---

## Groups, settings, and imports

All routes in this section require a **Clerk session JWT**.

| Method & Path | Auth / role | Request | Response | Main errors |
| --- | --- | --- | --- | --- |
| `POST /v1/groups` | Clerk JWT | `{ id, name (1–80), currency, kind?: "trip"\|"home"\|"friend", description? (≤400), startDate?, endDate?, members: [{ id, name (1–60), userID?, email?, phone? }] (1–50) }`. Caller's `userID` must appear once; other `userID`s must be known accounts. | `201` `{ ok: true }` (`200` on idempotent retry by creator) | `409` (ID in use by another user, deleted group ID reused, or 100-group limit), `422` |
| `POST /v1/groups/:groupID/update` | Member (active member if changing `kind`) | Partial `{ name?, kind?: "trip"\|"home", currency?, simplify?, description?: string\|null, startDate?: string\|null, endDate?: string\|null }`. Switching to `trip` requires both dates; `friend` groups cannot change `kind`. | `200` `{ ok: true }` | `403`, `404`, `409` (changing currency while entries or pending settlements exist), `422` |
| `POST /v1/groups/:groupID/archive` | Member | `{ archived: boolean }` | `200` `{ ok: true }` | `403`, `404`, `422` |
| `POST /v1/groups/:groupID/leave` | Member | No body required. Deletes the group if no members remain. | `200` `{ ok: true }` | `403`, `404` |
| `POST /v1/groups/:groupID/delete` | Active group creator | No body required. Permanently deletes the group and its history. | `200` `{ ok: true }` | `403` |
| `GET /v1/groups/:groupID/history` | Active member | Query: `expense` (entry ID), `member` (member ID), `type` (`expense\|refund\|credit\|settlement\|receipt\|member\|group`), `from`/`to` (`YYYY-MM-DD`, UTC days), `since`/`until` (`YYYY-MM-DDTHH:MM:SS.sssZ`), `before` (integer cursor ID). Page size: 20. | `200` `{ events: [{ id, actor, member, actorName, timestamp, type, entity, expense, action, title, reason, receiptChanges, currency, chargedCurrency, changes, payment? }], next: number \| null }` | `403`, `405` (non-GET), `422` |
| `POST /v1/groups/:groupID/categories` | Active member | `{ categories: [{ path (1–120), archived: boolean }] (1–100) }` (max body `65,536` B) | `200` `{ ok: true }` | `403`, `413`, `422` |
| `POST /v1/groups/:groupID/default-split` | Member | `{ weights: Record<memberID, integer 1..1000> }` (`{}` resets to equal; max body `65,536` B) | `200` `{ ok: true }` | `403`, `422` |
| `POST /v1/groups/:groupID/payment-profile` | Active member | `{ methods: PaymentMethod[] \| null }` (`null` removes the group override) or legacy `{ venmo?, paypal?, mercado?, alias? }` (max body `65,536` B) | `200` `{ ok: true }` | `403`, `422` |
| `POST /v1/groups/:groupID/trip-rate` | Active member of a `trip` group | `{ currency, target, rateE8: integer 1..1e15 \| null }` (`target` must equal the trip's currency; `null` removes the saved rate; max body `65,536` B) | `200` `{ ok: true }` | `403`, `409` (trip currency/group changed), `422` |
| `POST /v1/groups/:groupID/repeat` | Member & entry author | `{ entryID, cadence: "off" \| "daily" \| "weekly" \| "monthly" \| "yearly" }` (ordinary fixed-currency expenses only; max body `65,536` B) | `200` `{ ok: true }` | `403`, `422` |
| `POST /v1/groups/:groupID/import` | Member | `{ rows: [{ title, day, payer, amount, currency, splits: [{ name, amount }], exchange?, category?, handled?, sourceGroup?, sourceID? }] (1–80) }` (expenses only; rejects `payment: true`; max body `512,000` B) | `200` `{ inserted: number }` | `403`, `413`, `422` |
| `POST /v1/import/splitwise` | Clerk JWT (active member if targeting existing `groupID`) | `{ group?: { id, name, kind, currency }, groupID?, settlementCurrency?, people: [{ name, displayName?, memberID?, userID?, me? }] (1–50), rows: [{ title, day, payer, amount, currency, category?, payment?, refund?, splits, payers?, exchange? }] (1–1,500) }` (max body `2,000,000` B). See [SPLITWISE_IMPORT.md](SPLITWISE_IMPORT.md). | `201` (new group) or `200` (existing group) `{ groupID, created, inserted, duplicates, people: [{ name, memberID }] }` | `403`, `409` (ID collision, 100-group or 5,000-entry limit), `413`, `422` |

---

## Members, invitations, and join

All routes in this section require a **Clerk session JWT**. `:inviteID` is a 64-character hex hash (`/^[a-f0-9]{64}$/`).

| Method & Path | Auth / role | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/groups/:groupID/members` | Active member | — | `200` `{ claimEmails: [{ memberID, email }] }` (active unclaimed placeholders with saved claim emails) | `403` |
| `POST /v1/groups/:groupID/members` | Active member | `{ id, name (1–60), userID?, email?, phone? }`. `userID` must be a known account; `email`/`phone` are stored only for placeholders. Adding a known `userID` triggers a best-effort invite email. | `201` `{ id }` (`200` if `id` or `userID` already exists in the group) | `403`, `409` (membership changed or 50-member / 100-group limit), `422` |
| `POST /v1/groups/:groupID/members/:memberID/rename` | Active member (placeholder or own seat) | `{ name }` (1–60 chars) | `200` `{ ok: true }` | `403`, `404` (cannot rename), `422` |
| `POST /v1/groups/:groupID/members/:memberID/email` | Active member (unclaimed placeholder target) | `{ email: string \| null }`. Changing the email revokes non-email invites for that placeholder. | `200` `{ id, email }` | `403`, `422` |
| `POST /v1/groups/:groupID/members/:memberID/remove` | Member (cannot target self) | `{ mode?: "archive" \| "delete" \| "restore" }` (defaults to `"archive"`). `"delete"` is rejected if the seat or any alias appears in active or combined-source entries. | `200` `{ ok: true, mode }` | `403`, `404`, `409` (member has expenses), `422` |
| `POST /v1/groups/:groupID/members/:memberID/link` | Active member | `{ userID }` (known person; cannot be archived in this group). Permanently claims or aliases the placeholder. | `200` `{ ok: true, placeholder: { memberID, name }, account: { userID, name, email }, keptMemberID, mergedMemberID, moved: { expenses, splits, receipts } }` | `403`, `404` (unknown person), `409` (placeholder unavailable) |
| `GET /v1/groups/:groupID/member-links` | Active member | — | `200` `{ links: [{ id, memberName, createdAt, actorName, userName }] }` (newest 50) | `403` |
| `POST /v1/groups/:groupID/members/:memberID/invite-email` | Active member | `{ email }` (emails a 7-day personal claim link to an active placeholder; rate-limited to 75/day app-wide, 20/day per sender, 1/min per recipient) | `200` `{ ok: true }` | `403`, `404`, `409`, `422`, `429`, `502`, `503` |
| `POST /v1/groups/:groupID/members/:memberID/sign-in-email` | Active member | `{}` (JSON body required; emails a sign-in reminder to a joined member's verified address; same email rate limits) | `200` `{ ok: true }` | `403`, `404` (not an active joined member), `422` (no verified email), `429`, `502`, `503` |
| `GET /v1/groups/:groupID/invites` | Active member | — | `200` `{ invites: [...] }` where each item has `kind` `"group"`, `"person"`, or `"member"`, plus `id`, `memberID`, `memberName`, `expiresAt`, and `recipientName` (`person`) or `recipientEmail?` (`member`) | `403` |
| `POST /v1/groups/:groupID/invites` | Active member | `{}` (reusable 7-day group invite), `{ memberID, email? }` (invite existing placeholder), or `{ name, email? }` (create + invite new placeholder) | `200` `{ url, code, id, memberID? }` | `403`, `409` (group full), `422` |
| `POST /v1/groups/:groupID/invites/direct` | Active member | `{ userID, memberID? }` (14-day inbox invite to a known person; max 20/hour per inviter) | `201` `{ id, expiresAt }` | `403`, `404`, `409` (already in group), `422`, `429` |
| `POST /v1/groups/:groupID/invites/:inviteID/resend` | Active member | No body required. Mints a fresh 7-day email invite and replaces the prior one. | `200` `{ ok: true }` | `403`, `404`, `409`, `429`, `502`, `503` |
| `POST /v1/groups/:groupID/invites/:inviteID/revoke` | Active member | No body required. Revokes a group, member, or direct invite. | `200` `{ ok: true }` | `403`, `404` |
| `POST /v1/join` | Clerk JWT | `{ token: string (≤100), preview?: boolean }`. Accepts 12-char codes (hyphens/spaces ignored, case-insensitive) or 72-char legacy tokens. Triggers `refreshIdentity`. | `200` `{ groupID, memberID }` when `preview: true`, else `{ ok: true, groupID }` | `403` (email-bound invite does not match verified primary email), `404` (invalid/expired), `409` (already claimed or capacity limit), `422`, `503` |

---

## People, friends, and invitation inbox

All routes require a **Clerk session JWT**. Split does not expose a public directory search (`/v1/people/search` returns `404`); see [PEOPLE_SEARCH.md](PEOPLE_SEARCH.md) for privacy rules.

| Method & Path | Auth | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/people/known` | Clerk JWT | — | `200` `[{ userID, name, avatarURL? }]` (accepted friends and active shared-group members) | `401` |
| `GET /v1/people/shared` | Clerk JWT | — | `200` `[{ userID, name, avatarURL? }]` (active shared-group members) | `401` |
| `GET /v1/friends` | Clerk JWT | — | `200` `[{ userID, name, avatarURL?, paymentMethods? }]` (`paymentMethods` appears only when the friend enables `shareWithFriends`) | `401` |
| `GET /v1/friends/requests` | Clerk JWT | — | `200` `[{ id, label, expiresAt }]` (unexpired outgoing friend requests sent by caller) | `401` |
| `POST /v1/friends/requests` | Clerk JWT | `{ email }` **or** `{ userID }` (exactly one; `userID` requires an active shared group; 60 requests/hour limit; expires in 14 days) | `202` `{ ok: true }` (uniform response for unknown, opted-out, pending, or eligible targets) | `422`, `429` |
| `POST /v1/friends/requests/:requestID/cancel` | Clerk JWT (sender) | No body required (`:requestID` is 64-char hex) | `200` `{ ok: true }` | `404` |
| `POST /v1/friends/:userID/remove` | Clerk JWT | No body required (`:userID` matches `[\w-]{1,128}`). Removes friendship for both accounts; leaves groups intact. | `200` `{ ok: true }` | `404` |
| `GET /v1/invitations` | Clerk JWT | — (triggers `refreshIdentity`) | `200` `{ invitations: [{ id, kind: "direct"\|"email"\|"friend"\|"linked", groupID, groupName, groupKind, memberCount, inviterName?, memberName?, expiresAt }] }` (up to 50) | `401` |
| `POST /v1/invitations/:id/accept` | Clerk JWT (recipient) | No body required (`:id` is 64-char hex) | `200` `{ ok: true, groupID }` (group invite), `{ ok: true }` (friend request), or `{ ok: true, dismissed: true }` (`linked` notice) | `404`, `409` (expired/claimed email invite), `503` |
| `POST /v1/invitations/:id/decline` | Clerk JWT (recipient) | No body required (`:id` is 64-char hex) | `200` `{ ok: true }` or `{ ok: true, dismissed: true }` (`linked` notice) | `404` |

---

## Entries, settlements, refunds, and pending

All routes require a **Clerk session JWT**. See [REFUNDS_AND_PENDING.md](REFUNDS_AND_PENDING.md) for refund bounds and pending-balance semantics.

| Method & Path | Auth / role | Request | Response | Main errors |
| --- | --- | --- | --- | --- |
| `POST /v1/entries` | Member (active member required for `settlement`, `bill`, or `phase`) | `Entry` object plus optional `photos?: [{ id, data }]` (up to 4 base64 JPEGs ≤240 KiB each, `expense` only; max body `1,650,000` B) | `200` `{ ok: true }` (`expense`/`refund`) or `{ ok: true, status }` (`settlement`). Idempotent on identical retry. | `403`, `404` (linked refund's original missing), `409` (ID collision, refund guard conflict, combined original, or receipt cap), `413`, `422` |
| `POST /v1/settlements` | Active member | Same as `POST /v1/entries`, restricted to `kind: "settlement"` without `photos` (max body `1,650,000` B). Counts toward balances immediately in `pending` status. | `200` `{ ok: true, status: "pending" \| "approved" \| "declined" \| "cancelled" }` | `403`, `409`, `422` |
| `POST /v1/settlements/:id/approve` | Active member who is recipient or group creator | Optional query: `group=<groupID>`. No body required. First decision is final. | `200` `{ ok: true, status: "approved" }` | `403`, `409` (already resolved differently) |
| `POST /v1/settlements/:id/decline` | Active member who is recipient or group creator | Optional query: `group=<groupID>`. No body required. Tombstones the settlement entry. | `200` `{ ok: true, status: "declined" }` | `403`, `409` (already resolved differently) |
| `POST /v1/entries/:id/edit` | Active member (`expense`), or active author (`refund`); author required for `photos`; payer/author required for `pending`/`pendingNote` or `disputeReply` | `{ original: Entry, entry: Entry, photos?: [{ id, data }], disputeReply?: string (≤2,000), reason? }` (max body `1,350,000` B). `original` must match the stored entry. | `200` `{ ok: true }` | `403`, `409` (concurrent edit, deleted, combined, dispute state, handled amounts, or receipt cap), `413`, `422` (payments cannot be edited, refund/recurring/validation rules) |
| `POST /v1/entries/:id/edit-preview` | Same as `/edit` | `{ original: Entry, entry: Entry, nightPrices?, disputeReply? }` (max body `1,350,000` B). Saves nothing. | `200` `{ entry: Entry, balanceChanges: Record<memberID, number> }` | Same as `/edit` |
| `POST /v1/entries/:id/delete` | Member & entry author | `{ original?: Entry, reason? }` (JSON body required; max body `1,350,000` B). Verifies `original` if supplied. Idempotent if already deleted. | `200` `{ ok: true }` | `403` (not author, or pending settlement which must be declined via `/v1/settlements/:id/decline`), `409` (changed, combined, active combination source, or open dispute), `422` (expense has linked refunds) |
| `POST /v1/entries/:id/restore` | Active member & entry author | `{}` (JSON body required). Restores a deleted non-combined expense if all participant seats still exist. | `200` `{ ok: true }` | `404`, `409` (hidden by combination or seats changed), `422` |
| `POST /v1/entries/:id/pending` | Active member who is author or payer/receiver | `{ pending: boolean, note?: string \| null (≤500), reason? }` (max body `65,536` B) | `200` `{ ok: true, pending: boolean }` | `403`, `404`, `409` (open dispute, combined, concurrent change), `422` |
| `POST /v1/entries/:id/resolve` | Active member who is author or payer/receiver | `{ action: "confirm" }`, `{ action: "adjust", amount, statementAmount? }` (non-itemized; rescales splits/payers), or `{ action: "refund", refund: Entry }` (expenses; confirms and inserts linked refund atomically). Max body `65,536` B. | `200` `{ ok: true }` (or `{ ok: true, amount }` for `adjust`) | `403`, `404`, `409` (no longer pending, open dispute, combined, duplicate refund ID, concurrent change), `422` |
| `GET /v1/entries/:id/charged-amount-history` | Member | — | `200` `{ history: [{ id, previousCurrency, previousAmount, chargedCurrency, chargedAmount, changedAt }] }` (newest 100) | `403`, `404` |

---

## Handled expenses and outside payments

All routes require a **Clerk session JWT** and an **active group membership**.

| Method & Path | Auth / role | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `POST /v1/entries/:id/handled` | Active member | `{ handled: boolean, paid?: Record<memberID, number>, preview?: boolean, reason? }`. `paid` (amounts already paid in settlement currency) is only allowed when `handled: true`. | `200` `{ ok: true }`, or with `preview: true`: `{ entry, progress: [{ memberID, alreadyPaid, share, difference }], balanceChanges }` | `404`, `409` (combined, open dispute, active individual handled-amount reports, concurrent change), `422` |
| `POST /v1/entries/:id/handled-baseline` | Active member | `{ paid: Record<memberID, number>, preview?: boolean }` **or** `{ clear: true, preview?: boolean }` (mutually exclusive; expense must already be `handled`) | `200` `{ ok: true }`, or with `preview: true`: `{ entry, progress, balanceChanges }` | `404`, `409` (not handled, combined, open dispute, individual handled amounts, concurrent change), `422` |
| `GET /v1/entries/:id/handled-response` | Active member | — | `200` `{ report: null }` or `{ report: { id, decision: "approve" \| "decline" \| null, canRespond: boolean } }` | `404` |
| `POST /v1/entries/:id/handled-response` | Active member who is a creditor on the handled expense | `{ report: number, action: "approve" \| "decline" }` | `200` `{ ok: true, decision }` | `403`, `404`, `409` (report changed, already responded, or open dispute), `422` |
| `GET /v1/entries/:id/handled-amounts` | Active member | — | `200` `{ options: HandledAmount[], reports: [{ id, debtor, creditor, currency, amount, actor, decision, reversed, decisionActor, createdAt, decidedAt, canRespond }] }` | `404` |
| `POST /v1/entries/:id/handled-amounts` | Active member (debtor for `report`; creditor for `approve`/`decline`) | Report: `{ action: "report", report: validID, creditor: memberID, currency, amount }`. Respond: `{ action: "approve" \| "decline", report: validID }`. | `200` `{ ok: true, report }` (`report`) or `{ ok: true, decision }` (`approve`/`decline`) | `403`, `404`, `409` (report ID collision, reversed, already decided, amount exceeds remaining debt, open dispute, concurrent change), `422` |

---

## Expense disputes

All routes require a **Clerk session JWT** and an **active group membership**.

| Method & Path | Auth / role | Request | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/disputes` | Active member | Optional query: `group=<groupID>` | `200` `{ disputes: [{ id, entryID, groupID, title, openedAt, canResolve, canWithdraw, comment, actorName }] }` | `401` |
| `GET /v1/disputes/activity` | Active member | Optional query: `group=<groupID>` | `200` `{ events: [{ id, entryID, groupID, title, action, comment, at, actorName }] }` (newest 100) | `401` |
| `GET /v1/entries/:id/dispute` | Active member | — | `200` `{ open, canDispute, canResolve, canWithdraw, history: [{ id, action, actorName, comment, at }] }` | `404` |
| `POST /v1/entries/:id/dispute` | Active member (participant for `open`; payer/recorder for `dismiss`; disputer for `withdraw`) | `{ action?: "open" \| "dismiss" \| "withdraw", comment?: string (≤2,000) }`. `action` defaults to `"open"`. `comment` is required for `open` and `dismiss`. | `201` `{ ok: true, id }` (`open`) or `200` `{ ok: true }` (`dismiss`/`withdraw`) | `403`, `404`, `409` (already open, none open, or concurrent change), `422` |

To resolve a dispute by editing the expense, call `POST /v1/entries/:id/edit` with `disputeReply` (required) and a changed amount, split mode, or participant breakdown.

---

## Combining expenses

All routes require a **Clerk session JWT** and an **active group membership**.

| Method & Path | Auth / role | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/groups/:groupID/combine-suggestions` | Active member | — | `200` `{ suggestions: [{ title, entryIDs }] }` (up to 10 nearby same-destination multi-payer ride matches) | `403` |
| `GET /v1/groups/:groupID/combine-activity` | Active member | — | `200` `{ events: [{ entryID, title, count, actor, at, action: "combine" \| "uncombine" }] }` | `403` |
| `POST /v1/groups/:groupID/combine` | Active member | `{ entryIDs: validID[] (2–50), title?, splitMode?: "equal"\|"shares"\|"exact"\|"percent"\|"adjustment", parts?: [{ memberID, amount }], preview?: boolean, revision?: string }`. Eligible expenses share a currency and have no refunds, recurrence, conversion, nights, spread, pending, or handled state. | `preview: true`: `200` `{ preview: true, expense, sources: [{ id, title, receiptIDs }], revision }`. Commit: `201` `{ entryID, expense, sources }`. | `403`, `409` (ineligible expense, stale `revision`, concurrent change), `422` |
| `POST /v1/entries/:id/uncombine` | Active member | No body required. Idempotent if already undone. | `200` `{ entryIDs: string[] }` (restored original expense IDs) | `404`, `409` |

---

## Receipts, itemized claims, and receipt inbox

All routes require a **Clerk session JWT**. Receipt image payloads (`data`) must be base64-encoded JPEGs of at most 240 KiB (PDFs are rejected with `422`).

| Method & Path | Auth / role | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/entries/:id/receipts/:receiptID` | Member (including archived) | — | `200` `image/jpeg` raw bytes | `404` |
| `POST /v1/entries/:id/claim` | Active member | `{ itemID, original: memberID[], memberIDs: memberID[], mergeEdits?: boolean, shares?: Record<memberID, 1..100000>, preview?: boolean }` (`100` = 1× weight) | `200` `{ ok: true, closed: boolean }` (or `{ entry }` with `preview: true`) | `404`, `409` (no bill, item refunded, claims changed when `mergeEdits !== true`, concurrent change), `422` |
| `POST /v1/entries/:id/close` | Active payer (or author if payer is a placeholder) | `{ memberIDs: memberID[], preview?: boolean }` (active members assigned to any still-unclaimed items) | `200` `{ ok: true, closed: true }` (or `{ entry }` with `preview: true`) | `403`, `404`, `409` (no bill, open item refunded, concurrent change), `422` |
| `POST /v1/entries/:id/reopen` | Active member | `{ preview?: boolean }` (JSON body required when currently closed) | `200` `{ ok: true, closed: false }` (or `{ entry }` with `preview: true`) | `404`, `409` |
| `POST /v1/entries/:id/receipt-people` | Active member | `{ add: memberID[], remove: memberID[], preview?: boolean }`. Updates all items on an itemized bill, or recomputes an equal split on a photo-only expense. | `200` `{ ok: true, closed: boolean \| null }` (or `{ entry }` with `preview: true`) | `404`, `409` (no bill and no photo, combined, refunded item, concurrent change), `422` |
| `GET /v1/groups/:groupID/receipts` | Member (including archived) | — | `200` `{ receipts: [{ id, groupID, uploadedBy, createdAt, bytes, note? }] }` | `403` |
| `POST /v1/groups/:groupID/receipts` | Active member | `{ id: validID, data: string, note?: string \| null (≤200) }` (max body `400,000` B) | `201` `{ id }` (`200` on retry by uploader or if already attached in the group) | `403`, `409` (ID used by another uploader, inbox full at 50, or 100 MiB service cap), `413`, `422` |
| `GET /v1/groups/:groupID/receipts/:receiptID` | Member (including archived) | — | `200` `image/jpeg` raw bytes | `403`, `404` |
| `POST /v1/groups/:groupID/receipts/:receiptID/delete` | Active member & original uploader | No body required. Idempotent if already absent. | `200` `{ ok: true }` | `403` |
| `POST /v1/groups/:groupID/receipts/:receiptID/pair` | Active member | `{ entryID: validID }` (live, non-combined expense in the same group with <4 receipts) | `200` `{ ok: true, entryID, receiptID }` | `403`, `404`, `409` (expense already has 4 receipts, duplicate receipt ID, concurrent change), `422` |
| `POST /v1/entries/:entryID/receipts/:receiptID/move` | Active member | `{ entryID: validID \| null }`. `null` returns the receipt to the group inbox; another expense ID in the same group moves it there. | `200` `{ ok: true, entryID, receiptID }` | `403`, `404`, `409` (4-receipt or 50-inbox limit, duplicate receipt ID, concurrent change), `422` |

---

## Social (comments and likes)

All routes require a **Clerk session JWT** and group membership.

| Method & Path | Auth / role | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/entries/:id/comments` | Member | — | `200` `{ comments: [{ id, entryID, authorUserID, authorName, body, createdAt, mine, disputeAction? }] }` | `403`, `404` |
| `POST /v1/entries/:id/comments` | Member | `{ body: string }` (1–2,000 chars) | `201` `{ id, entryID, authorUserID, authorName, body, createdAt, mine: true }` | `403`, `404`, `422` |
| `DELETE /v1/entries/:id/comments/:commentID` (also accepts `POST`) | Member & comment author | No body required | `200` `{ ok: true }` | `403`, `404`, `409` (dispute comments cannot be deleted) |
| `POST /v1/entries/:id/like` | Member | No body required (toggles caller's like) | `200` `{ liked: boolean, count: number }` | `403`, `404` |

---

## Device authorization and token management

Device pairing follows an OAuth-style code flow: the CLI or Finance client calls `/v1/device/start`, the signed-in user reviews and approves the 8-character code in Split (web or iOS) with a Clerk JWT, and the client polls `/v1/device/poll` once to exchange the code for a hashed bearer token.

| Method & Path | Auth | Request body | Response | Main errors |
| --- | --- | --- | --- | --- |
| `POST /v1/device/start` | None | `{ name (1–80), scope?: "cli" \| "finance", capabilities?: ["charges:write"] }`. `capabilities` is only valid with `scope: "finance"`. Rate-limited to 15 pending requests per IP (10,000 global). | `201` `{ device (72-char secret), code ("XXXX-XXXX"), verification_uri, expires_in: 600, interval: 5, scope? }` | `422`, `429` |
| `POST /v1/device/poll` | None | `{ device: string (72 chars) }` | `202` `{ status: "pending" }` while unapproved; `200` `{ token }` (`spl_*` or `sfi_*`) once approved (single-use) | `400`, `410` (expired or already used) |
| `GET /v1/device/status` | Clerk JWT **or** any device token (`spl_*` / `sfi_*`) | — | `200` `{ userID, deviceID? }` | `401` |
| `POST /v1/device/logout` | Any device token (`spl_*` / `sfi_*`) | No body required. Revokes the caller's own token immediately. | `200` `{ revoked: true }` | `401`, `404` (with Clerk JWT) |
| `GET /v1/device/tokens` | Clerk JWT only | — | `200` `[{ id, name, created_at, last_used, scope, is_remote, capabilities? }]` (`capabilities` present when `scope === "finance"`) | `401`, `403` (device token) |
| `POST /v1/device/tokens` | Clerk JWT only | `{ name (1–80) }` (max body `1,024` B). Mints a remote MCP-only token (`is_remote: 1`). | `201` `{ connection: { id, name, created_at, last_used: null, scope: "cli", is_remote: 1 }, token }` | `403`, `413`, `422` |
| `POST /v1/device/revoke` | Clerk JWT only | `{ id: string }` | `200` `{ revoked: true }` | `400`, `403`, `404` |
| `POST /v1/device/review` | Clerk JWT only | `{ code: string }` (8 chars; spaces and hyphens stripped). Inspects a pending request without approving. | `200` `{ name }` (`cli`) or `{ name, scope: "finance", capabilities? }` (`finance`) | `403`, `404` (expired/used), `422` |
| `POST /v1/device/approve` | Clerk JWT only | `{ code: string }` (8 chars; spaces and hyphens stripped). Approves the pending request for the caller. | `200` `{ name }` (`cli`) or `{ name, scope: "finance", capabilities? }` (`finance`) | `403`, `404` (expired/used), `422` |

---

## CLI and MCP

Both endpoints expose the same JSON-Schema-validated tool catalog defined in [`cli/lib/catalog.mjs`](../cli/lib/catalog.mjs). See [`cli/README.md`](../cli/README.md) for usage examples and command lists.

| Method & Path | Auth | Request | Response | Main errors |
| --- | --- | --- | --- | --- |
| `POST /v1/cli` | Local CLI device token (`spl_*`, `scope: "cli"`, `is_remote: 0`) | `{ name: string, arguments?: Record<string, unknown> }` (max body `1,650,000` B). Reviewed writes return a preview with a `revision` fingerprint until confirmed with `yes: true` and `revision`. | `200` command-specific JSON result | `401`, `403` (Clerk JWT, Finance token, or remote MCP token), `404` (unknown command or resource), `405` (non-POST), `409` (stale `revision`), `413`, `422` |
| `POST /mcp` | Local CLI **or** remote MCP token (`spl_*`, `scope: "cli"`) | Stateless MCP Streamable HTTP (`application/json`, `Accept: application/json, text/event-stream`, JSON-RPC 2.0 `tools/list` and `tools/call`; max body `1,650,000` B). If an `Origin` header is sent, it must equal `APP_URL`. | `200` JSON-RPC 2.0 response (`receipts_get` returns MCP `image` content; `members_link` also sets `structuredContent`; handled domain errors return `{ isError: true, content }`) | `401`, `403` (Clerk JWT, Finance token, or untrusted `Origin`), `405` (non-POST, `Allow: POST`), `413` |

**Example `POST /v1/cli` call:**

```json
{
  "name": "groups_list",
  "arguments": {}
}
```

---

## Finance integration

All routes under `/v1/integrations/finance/*` require a **Finance device token (`sfi_*`, `scope: "finance"`)**. Every collection returns only groups and records where the connected member is involved (`paid > 0` or `share > 0` for expenses/refunds; sender or recipient for settlements). See [`docs/LEDGERLY_EXPORT.md`](LEDGERLY_EXPORT.md) for complete field schemas and balance semantics.

| Method & Path | Auth / capability | Request | Response | Main errors |
| --- | --- | --- | --- | --- |
| `GET /v1/integrations/finance/capabilities` | Finance token | — | `200` `{ capabilities: string[] }` | `401`, `403` |
| `GET /v1/integrations/finance/expenses` | Finance token | Query: `page` (positive int, default `1`), `q` (case-insensitive substring ≤120 chars), `receipts=1` | `200` `{ page, pageSize: 25, total, balances? (unfiltered page 1 only), expenses: [...] }` | `403`, `409` (snapshot cap) |
| `GET /v1/integrations/finance/refunds` | Finance token | Query: `page` (default `1`) | `200` `{ page, pageSize: 25, total, refunds: [...] }` | `403`, `409` |
| `GET /v1/integrations/finance/settlements` | Finance token | Query: `page` (default `1`) | `200` `{ page, pageSize: 25, total, settlements: [...] }` | `403`, `409` |
| `GET /v1/integrations/finance/receipts/:entryID/:receiptID` | Finance token | `:entryID` (`[\w-]{8,80}`), `:receiptID` (`[\w-]{8,321}`). Limited to live expenses where viewer has `paid > 0` or `share > 0`. | `200` `image/jpeg` raw bytes | `403`, `404` |
| `POST /v1/integrations/finance/expenses/:entryID/charge` | Finance token with `charges:write` | Header: `Idempotency-Key` (`/^[\w-]{16,100}$/`, scoped per device token). Body: `{ chargedAmount, chargedCurrency, rateE8, basis: { amount, currency, statementAmount: number \| null } }`. | `200` `{ expense: { id, exchange, conversion: { currency, total, paid, share } }, applied: boolean }` (`applied: false` on idempotent replay) | Coded `{ error, code }`: `403` (`scope_required`, `not_author`, `not_active_member`), `404` (`expense_not_found`), `409` (`in_progress`, `not_sole_payer`, `pending`, `expense_changed`), `422` (`idempotency_key_required`, `invalid`, `idempotency_conflict`, `same_currency`) |
