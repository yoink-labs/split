# Split exports for Ledgerly

The [Finance responses](examples/ledgerly/finance-feed.json) and [CLI JSON file](examples/ledgerly/cli-export.json) come from the same fictional Lisbon trip, viewed as Alex. The [capture command](#reproduce-the-examples) runs both clients against a local Worker with a fresh D1 database.

## Endpoints and access

| Client | Entry point | Scope |
| --- | --- | --- |
| Finance | `GET /v1/integrations/finance/expenses` | Expenses in groups visible to the connected member where their native `paid > 0` or `share > 0`. This includes other-paid, multi-payer and zero-share expenses. |
| Finance | `GET /v1/integrations/finance/refunds` | Refunds and credits in those groups where the member received money back or is owed a credit. |
| Finance | `GET /v1/integrations/finance/settlements` | Payments in those groups where the member is the sender or recipient. Includes reports that no longer affect the balance. |
| CLI | `split-finance groups export --group GROUP_ID --format json --out trip.json` | The full visible group ledger, including entries with zero involvement for the exporter. The CLI calls `POST /v1/cli` with operation `groups_export`. MCP uses the same operation. |

Use `Authorization: Bearer TOKEN` with a Split Finance device token for the Finance routes. A signed-in Split account approves the connection through the existing device flow (`POST /v1/device/start` with `scope: "finance"`, browser approval, then `POST /v1/device/poll`). Existing Finance connections can read the new fields and routes after the Worker deploys. The optional `charges:write` capability covers charge updates. For CLI, use `split-finance login` or supply the existing CLI device credential via `SPLIT_TOKEN`. Finance and CLI tokens have separate scopes. The Worker checks current group membership and uses the same archived member visibility as the Split ledger.

Each Finance route returns integer `page`, `pageSize` (25), `total` and an array named `expenses`, `refunds` or `settlements`. `page` defaults to 1 for an absent, invalid or nonpositive value. Fetch up to `ceil(total / pageSize)`; pages beyond the end return an empty array. Sort order is newest `date` first, with ascending `id` for ties. Each request reads current data. When the ledger changes during a scan, repeat the scan and deduplicate by ID before treating an absent record as removed. The snapshot caps are 100 visible groups and 5,000 live entries, beyond which the Worker returns 409. The existing expense filters are `q` (trimmed, case-insensitive substring, up to 120 characters, matching expense title, group name, category or bill item title) and `receipts=1` (receipt photo or itemized bill). CLI export is one full file, with `entries` ascending by `createdAt` text.

## Identity and amounts

All IDs are opaque strings. Use `id` to upsert the same entry across sources and `groupID` to identify the trip. `viewerMemberID`, payer IDs, split IDs and payment parties are **group member IDs**. In Finance expenses they join to that row’s `members[].id`. In CLI JSON they join to `group.members[].id`. `group.members[].userID` is a separate nullable account ID. A merged duplicate seat resolves to its canonical member ID in both the roster and expense allocations. Names reflect the current display name and can change while the seat ID stays the same. Keep associations scoped to `groupID`. Ledgerly owns person matching across groups and sources.

JSON amounts are integers in Split’s stored minor units, two decimal places per currency. For example, `6001` in `EUR` is EUR 60.01. Codes are uppercase currency strings. Expenses, refunds and payments carry positive total magnitudes. Payer and split amounts are nonnegative magnitudes; both arrays sum separately to the total in their own currency. For the member’s categorized spend use `signedShare` in the native currency. In the converted currency, use `conversion.share` with the sign from `kind`. Use `share` for spend attribution, `paid` for cash advanced or received, and settlement rows for repayments. Ledgerly owns account matching and budgets.

### “I still owe”

Read `balances` from the **first unfiltered page** of `GET /v1/integrations/finance/expenses`. It covers the whole ledger even when the page contains only 25 expenses. It is absent on later pages, searches and receipt-only requests.

Each row contains `groupID`, `viewerMemberID`, `currency` and a signed integer `amount` in settlement minor units. Negative means the viewer owes money. Positive means the viewer is owed money. Only nonzero group and currency pairs appear. To display “I still owe”, apply the group filter, take the magnitude of each negative balance, then sum those amounts by currency. A credit in one group cannot pay a debt in another.

Replace the entire balance list on refresh. An empty array clears any previous debt. A missing field indicates that this response supplies no balance snapshot. The snapshot already includes pending entries, refunds, effective group payments and amounts handled outside Split. Adding those again would double count them. It also covers a payment that still counts after an edit removed the viewer's share and the purchase disappeared from the expense feed.

### Expenses and refunds

“Optional” means omitted in JSON. Nullable fields are present and can contain JSON `null`.

| Finance name | CLI JSON location | Type and meaning |
| --- | --- | --- |
| `id`, `groupID`, `kind`, `title` | `entries[]` | Strings. `kind` is `expense` or `refund` here. CLI also carries `settlement` entries. |
| `date`, `group` | `entries[].createdAt`, `group.name` | Recorded entry timestamp string and display name. The entry date can predate when it was added to Split. |
| `amount`, `currency` | `entries[]` | Integer native total and native currency string. |
| `category`, `notes` | `entries[]` | Optional strings recorded on the entry. |
| `pending`, `handled` | `entries[]` | Optional booleans emitted when true. Pending spending counts in balances. Handled expenses still count as spending and can have a remaining balance when the amounts already paid differ from the current shares. |
| `balance` | `entries[].spending.balance` | The viewer’s signed contribution from this entry alone, as `{currency, amount}`. Uses the same sign and units as `balances`. Includes active outside adjustments. Separate refunds and group payments have their own effects. |
| `handledAmounts`, `handledBaseline` | `entries[]` | Optional arrays of `{debtor, creditor, currency, amount}`. Finance includes only active transfers involving the viewer, with group member IDs and positive settlement minor units. CLI retains the group’s raw lines. |
| `viewerMemberID` | Root and `entries[].spending` | Connected member ID string. |
| `members` | `group.members` | Expense rows include the full authorized group roster projected to `{id: string, name: string}[]`, including nonpaying debtors, seats absent from the expense, and archived seats retained by the ledger. |
| `paid`, `share`, `signedShare` | `entries[].spending` | Integers. `paid` is the member’s contribution on an expense or receipt of funds on a refund. `share` is the member’s expense portion or refund credit. Each is zero when the member has no amount. `signedShare` adds expense share and subtracts refund share. |
| `payers` | `entries[].spending.payers` | Array of `{memberID: string, amount: integer}`. Includes the legacy single payer when raw CLI `entries[].payers` is absent. Raw `entries[].paidBy` is one payer or refund receiver. |
| `splits` | `entries[].splits` | Array of `{memberID: string, amount: integer}`. Optional historical stay fields are `nights` (integer) and `stay` (`{start: string, end: string}`, calendar dates). |
| `refundOf`, `refundItems` | `entries[].spending` | Nullable original expense ID and array of original bill item ID strings. Raw CLI fields are optional. Unlinked credits have a null original ID. |
| `spendCategory` | `entries[].spending` | Nullable category string. Uses the linked original’s current category when available, then the row’s recorded category. Use this to reverse category spend even if the refund itself has no category. |
| `receiptIDs` | `entries[].receiptIDs` | Array of receipt ID strings. A combined expense’s receipt IDs are up to 321 characters. Finance can download eligible receipt images from `GET /v1/integrations/finance/receipts/EXPENSE_ID/RECEIPT_ID`. |
| `bill` | `entries[].bill` and `entries[].items` | Optional Finance bill with boolean `closed`, integer `tax` and `tip`, and `items[]` with string `id` and `title`, integer `amount` (the item price before tax and tip) and viewer `share` (including the viewer’s portion of tax and tip), boolean `mine`, and string-array `claimants` of display names. CLI retains its existing raw bill and item export. |
| `exchange` | `entries[].exchange` | Optional recorded FX object with string `target` currency, integer `rateE8`, calendar date string `date` and string `source`. Optional integer `statementAmount` is in `target` minor units. |
| `conversion` | `entries[].spending.conversion` | Finance omits it without recorded FX. CLI uses null. Otherwise it has string `currency`, integer `total`, `paid` and `share`, arrays `payers` and `splits` in that currency, and `provenance` (`recorded_rate` or `recorded_statement`). |
| `cardAmount` | `entries[].spending.cardAmount` | Null or `{amount: integer, currency: string, provenance: "recorded_statement"}`. This is the entry-level recorded statement amount. A refund amount of this provenance represents a credit magnitude. |

`rateE8 / 100000000` is target currency units per native currency unit. `source` is one of `Manual`, `Trip`, `BCRA`, `Frankfurter`, `Frankfurter blended`, or `Statement`. Rate-only conversions are stored ledger estimates. They use Split’s exact integer conversion and cent allocation. An explicit `statementAmount` overrides the converted total even when the retained rate came from another source. Split reallocates that total to payer and split portions for balance calculations. Those converted portions represent allocations of the entry total. Split has no bank verification, statement transaction ID, individual posted amount for each payer, or posted amount inferred from an entry’s native amount. For native purchases without recorded FX, `cardAmount` is null.

Use `handledAmounts` to explain individual reports. Unanswered and approved reports count once. Declined and reversed reports disappear. `handledBaseline` records transfers implied by what people already paid when marking the expense handled. An empty array means no such transfer for the viewer, so their original contribution still counts. A handled expense with no baseline is fully handled and contributes zero. Reopening suspends the baseline. Finance omits it until it applies again. Replace the arrays on refresh, including when they disappear. Neither array changes `paid`, `share` or `signedShare`, and neither creates a bank payment to match.

The existing Finance charge write can record a posted amount for an eligible foreign expense that the connected member authored and paid in full. It uses an idempotency key and a basis check, and records its change in Split’s history. The read exports expose the current stored amount.

The CLI retains raw `entries`, `summary` and `exportedAt` (timestamp string). `summary[].settlements` contains suggested transfers. `summary[].categories` uses the entry’s raw category. Use `entries[].spending.spendCategory` and the member’s signed share for Ledgerly category reversals. For the existing CSV formats, decimals are in currency units and the ledger member column is signed net effect.

### Settlements

Finance returns the following fields under `settlements[]`. CLI has the same fields under root `settlements[]`, covering all parties in the group, with the viewer and group name available at the root.

| Field | Type and meaning |
| --- | --- |
| `id`, `groupID`, `kind`, `date`, `currency`, `fromMemberID`, `toMemberID` | Strings. `kind` is `settlement`, `date` is the recorded payment timestamp, and the two member IDs identify the sender and recipient. Finance also includes string `group` and `viewerMemberID`. |
| `amount` | Positive integer native amount. From the viewer’s cash-flow perspective it is outgoing for the sender and incoming for the recipient. |
| `exchange`, `conversion` | Nullable recorded FX object and nullable `{amount: integer, currency: string}` effective conversion, for historical or other payments with stored FX. |
| `status` | String `pending` (unanswered), `approved` (confirmed), `declined` (denied), `cancelled`, or `settled` (legacy payment without a recorded recipient confirmation). |
| `effective` | Boolean indicating that the payment currently counts in Split balances. Under #101, an unanswered report counts immediately. Confirmation keeps that effect. Denial reverses it and leaves the report available under the same ID. |
| `reportedAt`, `reporterMemberID` | Nullable report timestamp and group member ID strings. Legacy entries without a report have null values. Reporter and payer may be different members. |
| `allocationType`, `expenseAllocations` | String `group_balance` and empty array. Split’s current and historical payment records contain no per-expense allocations. Suggested transfers, refunds, and payment reports do not create allocation records. |

Upsert by payment ID and apply only the current effective state. An unanswered or confirmed payment contributes once. A transition to denied removes that payment’s previous effect. In CLI exports, effective payments also appear in `entries`, with optional raw `paymentStatus`, `reportedAt` and `reporterMemberID`. Use root `settlements` as the payment source to avoid counting the same ID twice. Legacy imports and saved settlements retain the IDs and information Split recorded, including the absence of party confirmation. Deleted expenses and refunds are absent from live export. Split cannot recover links, posted amounts or allocations missing from the stored data.

## Reproduce the examples

With Node 22+ from the repository root:

```sh
npm ci --prefix worker
node worker/test/capture-ledgerly.mjs
npm test --prefix worker -- test/ledgerly.test.ts
```

The capture writes the actual CLI file and a JSON object containing the three Finance HTTP responses. Runtime-generated timestamps vary. Maya reported paying Alex USD 20.00 outside Split for dinner, leaving Alex a USD 13.00 credit. Alex already paid USD 20.00 toward the Airbnb, leaving USD 90.01 due before the separate EUR 10.01 refund (USD 11.01 at the recorded rate). The taxi has two payers, the pastry has no share for Alex, and Sam’s unrelated museum ticket appears only in the full group export. The USD 79.99 repayment clears the net, so `balances` is empty.

## Compatibility

The Worker deploy enables the expanded payloads. Use CLI 0.4.0 or later for the `split-finance` command. Older CLI installations that support `groups export --format json` also receive the new fields from the Worker. Finance readers can keep parsing the existing `expenses` response and must request `refunds` and `settlements` to ingest those records. In a CLI export, the presence of root `viewerMemberID` and `settlements` identifies the expanded payload. Native Split app versions do not affect export support.
