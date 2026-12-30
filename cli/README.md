# Split CLI and MCP

Install the Node CLI from the Yoink Labs tap (or, from a checkout, `npm install -g ./cli`). Homebrew installs Node and links the launcher. The installed executable is `split-finance`. On macOS, `/usr/bin/split` is the system file-splitting utility.

```sh
brew install yoink-labs/tap/split
split-finance --version
split-finance login
split-finance auth status --json
split-finance groups list --json
```

Approve the computer on the web under **AI & CLI → Manage access** (account menu, bottom of the sidebar) or in the iPhone app under **You → Connected computers**: enter the terminal code, review the computer name and approve. Both places list connected computers and revoke them. Codes expire after ten minutes. The browser page at `https://split-api.yoinklabs.dev/device` gives the same instructions. Use `split-finance login --no-open --name "Office Mac"` for a headless terminal.

Split stores the server origin and device token in an owner-only `~/.config/split/credentials.json` (or `$XDG_CONFIG_HOME/split/credentials.json`). The Worker stores a hash and checks revocation on every request. Use the app’s Connected computers screen to see last use or revoke a lost computer. To disconnect the current credential run `split-finance logout` for a preview, then `split-finance logout --yes`.

For automation, supply a device credential through your secret manager as `SPLIT_TOKEN`. `SPLIT_API_URL` defaults to `https://split-api.yoinklabs.dev`. Saved credentials are scoped to the issuing origin. Authenticate each machine separately to keep revocation independent.

## Upgrade to split-finance

Homebrew users can upgrade the same formula starting with CLI 0.4.0.

```sh
brew update
brew upgrade yoink-labs/tap/split
command -v split-finance
split-finance --version
split-finance auth status
```

Homebrew unlinks the old executable during the upgrade. For a global npm install, run `npm install -g ./cli` from the updated checkout using the same npm prefix as before. The package remains `@yoinklabs/split-cli`. For a downloaded archive, extract the new archive and run `./cli/bin/split-finance`. On Windows, use `node cli/bin/split-finance` from the extracted archive root.

Existing sign-in stays in `~/.config/split/credentials.json` or `$XDG_CONFIG_HOME/split/credentials.json`. Keep `SPLIT_TOKEN` and `SPLIT_API_URL` in scripts that already use them. Update scripts and the `command` path for local MCP servers, keeping their existing server ID and `mcp` argument. Remote MCP still uses the same URL and credential.

On macOS, `type -a split` should include `/usr/bin/split`. If it also finds an old Split launcher, check the file’s origin first. For instance, `readlink "$(brew --prefix)/bin/split"` can identify a leftover symlink into that installation’s `Cellar/split/<old-version>/bin/split`. Use `unlink` on a verified stale Homebrew or manual link in your install’s bin directory. Keep `/usr/bin/split` and any executable installed by another tool.

When npm previously linked the same checkout, it can leave a dangling link after the upgrade. On macOS or Linux, this removes only the old Split npm link.

```sh
prefix="$(npm prefix -g)"
old="$prefix/bin/split"
case "$(readlink "$old" 2>/dev/null || true)" in
  ../lib/node_modules/@yoinklabs/split-cli/bin/split|"$prefix"/lib/node_modules/@yoinklabs/split-cli/bin/split)
    unlink "$old"
    ;;
esac
```

On Windows, inspect any remaining `split`, `split.cmd` or `split.ps1` in the global npm prefix and remove only shims that point to the old `@yoinklabs/split-cli/bin/split` launcher. After cleanup, open a new shell so it resolves the new executable.

## Disputed expenses

Use `split-finance expenses dispute EXPENSE_ID --group GROUP_ID --comment 'The total should be $40'` to flag an expense you share. Open disputes are listed by `split-finance disputes list`, and `split-finance balances --group GROUP_ID` highlights the ones you can resolve.

If you paid or recorded the expense, use `split-finance disputes dismiss --group GROUP_ID --expense EXPENSE_ID --comment "The receipt confirms the total"`, or preview and confirm an `expenses edit` with `--dispute-reply`. If you opened the dispute, use `split-finance disputes withdraw`. `split-finance disputes history` shows the actions across your groups, and `split-finance history --group GROUP_ID --expense EXPENSE_ID` includes them in the expense’s audit trail. These commands also have matching MCP tools.

## Commands

`split-finance --help` lists commands. Each has `--json` and command-specific help, such as `split-finance expenses edit --help`. JSON results go to stdout. Interactive prompts go to stderr. With `--json --yes --revision VALUE`, stdout carries one JSON result and stderr stays empty, including for a stale revision (nonzero exit). Quote JSON arrays in your shell. Group, member and expense IDs come from list or create results.

`split-finance completion zsh|bash|fish` prints a completion script for commands and flags. For zsh, save it as `_split_finance` in a directory in `$fpath` or source it directly; for bash run `source <(split-finance completion bash)`, and for fish run `split-finance completion fish | source`. Homebrew installs all three completions.

```sh
split-finance groups create --name Weekend --self Alex --kind trip --currency USD --placeholders '["Maya"]'
split-finance groups show --group "$GROUP"
split-finance members list --group "$GROUP"
split-finance members add --group "$GROUP" --name Casey --email casey@example.com
split-finance friends request --email casey@example.com
split-finance friends list
split-finance members known
split-finance members invite --group "$GROUP" --user "$USER_ID"
split-finance invitations list
split-finance invitations accept --invitation "$INVITATION_ID"
split-finance profile discoverable --discoverable off
split-finance members add --group "$GROUP" --name Casey --user "$USER_ID"
split-finance invite --group "$GROUP"                    # general invitation
split-finance invite --group "$GROUP" --member "$MAYA"   # claim Maya’s placeholder
split-finance invite --group "$GROUP" --member "$MAYA" --email maya@example.com
split-finance invite --group "$GROUP" --name Jordan --email jordan@example.com
split-finance members update --group "$GROUP" --member "$MAYA" --email maya.new@example.com
split-finance members update --group "$GROUP" --member "$MAYA" --email none
split-finance join --invite "$INVITE"                    # link or code
```

Exact email and username searches find existing Split users. Partial names match people with a shared group. Use `invite --member` for someone already on the roster or `invite --name` to create a new placeholder. Share the returned link or code with the individual yourself.

An email on a placeholder lets the owner of that verified primary email claim the member’s history when they open Split on the web or iOS. If they already joined separately, Split merges the placeholder history into their membership. CLI users can claim a placeholder with `split-finance join --invite`. Changing or clearing the address revokes the placeholder’s existing invite links. Account holders manage their own sign-in email through Clerk.

Review a group’s change history with `split-finance history --group "$GROUP"`. Use `--expense` or `--member` to narrow it down, `--before` to request the next page, or `--json` for structured before/after values in integer minor units. Add `--reason` when editing or deleting an expense or recording a refund. The same commands and arguments are available as MCP tools.


```sh
split-finance expenses add --group "$GROUP" --title Dinner --payer "$ALEX" --amount 24.50
split-finance expenses add --group "$GROUP" --title Tickets --payer "$ALEX" --amount 30 \
  --mode exact --participants '["member-alex","member-maya"]' --values '["10.00","20.00"]'
split-finance expenses add --group "$GROUP" --title Cab --payer "$MAYA" --amount 10.01 \
  --mode percent --participants '["member-alex","member-maya"]' --values '["25","75"]'
split-finance expenses list --group "$GROUP"
split-finance balances --group "$GROUP"
split-finance balances --group "$GROUP" --member "$MEMBER"   # Signed balance breakdown
split-finance settle up --group "$GROUP" --from "$MAYA" --to "$ALEX" --amount 7.50
split-finance activity --group "$GROUP"
```

Replace sample IDs with the IDs in your group. Enter money as decimal major units. Responses use integer minor units, so USD 24.50 appears as `2450`. Balances stay separate by currency. Equal splits default to every member. For exact and percent splits, supply values in participant order. Use `payments record` (also spelled `settle up`) after money changes hands. The amount counts immediately once saved. The recipient or group creator can approve or reverse it while it is pending.

### Processing receipts, recording payments and undoing settlement

`receipts process` marks an expense's receipt reviewed and records that action in history. It is safe to repeat. `expenses show` and `expenses list` expose `receiptProcessed: true`. Item assignment and receipt closing can redistribute shares. Marking a receipt processed never does.

Balance-changing CLI commands return a preview by default. Review the amount, members, currency and revision. Repeat the same command with `--yes --revision VALUE` to save. A stale revision requires a new preview. Each revision belongs to one operation. In these fictional Best View examples, substitute the IDs from the corresponding group, expense and member lists.

```sh
split-finance receipts process --group "$GROUP" --expense "$BEST_VIEW"
split-finance payments record --group "$GROUP" --from "$MAYA" --to "$ALEX" --currency USD --amount 12.50 --json
split-finance payments record --group "$GROUP" --from "$MAYA" --to "$ALEX" --currency USD --amount 12.50 --json --yes --revision "$PAYMENT_REVISION"
split-finance expenses unsettle --group "$GROUP" --expense "$BEST_VIEW" --json
split-finance expenses unsettle --group "$GROUP" --expense "$BEST_VIEW" --json --yes --revision "$UNDO_REVISION"
```

When people paid something other than their current shares, say what each person already paid. Split then counts only the difference between that and each current share. With one payer, list what each other person sent them. If you list a payer, or several people paid, the amounts must add up to the total. `expenses handled-baseline` shows these amounts with each person's share and the difference, replaces them with `--paid`, or forgets them with `--clear`. `expenses show` lists the same lines under `handledProgress`. Reopening a handled expense keeps the amounts, and marking it handled again without `--paid` restores them.

```sh
split-finance expenses handled --group "$GROUP" --expense "$EXPENSE" --paid '[{"member":"MEMBER_ID","amount":"79.39"}]'
split-finance expenses handled-baseline --group "$GROUP" --expense "$EXPENSE"
split-finance expenses handled-baseline --group "$GROUP" --expense "$EXPENSE" --paid '[{"member":"MEMBER_ID","amount":"61.34"}]'
split-finance expenses handled-baseline --group "$GROUP" --expense "$EXPENSE" --clear
```

A whole-expense undo restores the outstanding shares of an expense marked handled, including marks from older clients. For a specific handled amount, list `expenses handled-amounts` and add `--report REPORT_ID` to both undo commands. The reporter or creditor can reverse that report even after approval. The original report, decision, reversal and independent payments remain in the ledger history. Group payments have no expense allocation, so undo never matches payments by amount or name.


Use `groups create --kind trip --start YYYY-MM-DD --end YYYY-MM-DD` for a scheduled trip or `--kind home` for an ongoing group. Use `groups update --kind` to change the type. In a trip, `expenses add` and `expenses edit` accept `--phase pre|during|post` to override the date-based phase. On edit, `--phase auto` restores the automatic phase. Use the same phase values with `expenses list` to filter the list. The matching MCP tools accept a `phase` argument. Pass `--reason` on a group type or expense phase edit to include a reason in `split-finance history`.

The expense list includes the date, payer names and a `shortID`. Every `--expense` flag accepts that `shortID`, or any unique prefix of at least eight characters, for expenses and refunds. `history --expense` with a refund's ID returns that refund's own changes. Foreign expenses use a saved trip rate when available. To override it, pass the group currency per unit of expense currency, for example `--currency BRL --rate 0.18` in a USD group. Without either rate, the result warns that the expense uses a separate balance. The `exchange` object records the rate, source and rate date. Imported expenses keep their original transaction date. A rate provider can return an earlier published date on weekends or holidays.

Any active group member can edit a group expense. Only the recorder can delete it. Preview first. Pass the returned revision to commit that exact change. A stale revision fails. Edit previews show both expense states, including attached receipt photos and the recurrence schedule. Use `--json` for machine-readable output. A confirmed edit prints just the result. A confirmed deletion also prints only its result. Use `--category Lodging` for overnight stays. The category flag also accepts custom labels from the group. The recorder can recategorize a refund with a category-only edit.

```sh
split-finance expenses edit --group "$GROUP" --expense "$EXPENSE" --title "Dinner for two"
split-finance expenses edit --group "$GROUP" --expense "$EXPENSE" --title "Dinner for two" --yes --revision "$REVISION"
split-finance expenses delete --group "$GROUP" --expense "$EXPENSE"
split-finance expenses delete --group "$GROUP" --expense "$EXPENSE" --yes --revision "$REVISION"
```

### Handle your share outside Split

```sh
split-finance expenses handled-amounts --group "$GROUP" --expense "$EXPENSE"
split-finance expenses handled-amounts --group "$GROUP" --expense "$EXPENSE" --action report --report "$REPORT_ID" --receiver "$CREDITOR" --currency USD --amount 15.00
split-finance expenses handled-amounts --group "$GROUP" --expense "$EXPENSE" --action approve --report "$REPORT_ID"
```

Choose a unique report ID and reuse it if you retry the same report. The expense balance changes immediately. The member owed that amount can confirm it or use `--action decline` to reverse it. Record an outside payment once. A group repayment already recorded in Split stays on the group ledger and has no expense allocation.

For a lodging edit, use `--stays` to update the guest’s dates and check the balance changes in the preview. Use `--night-prices '[{"day":"2026-11-12","amount":"125.00"}]'` to set actual prices for every booked night when the cost is repriced. Without `--night-prices`, a changed total keeps each night's proportion of the old prices, and a newly added night starts from their average. Historical payments remain recorded.

### Group and expense management

```sh
split-finance groups create --name Lisbon --self Alex --start 2026-12-01 --end 2026-12-05 --description "Pastéis tour"
split-finance groups update --group "$GROUP" --name "Lisbon 2026" --end none --simplify off
split-finance groups archive --group "$GROUP"                       # --action restore
split-finance groups leave --group "$GROUP"                         # preview, then --yes --revision VALUE
split-finance groups delete --group "$GROUP"                        # creator only, preview and revision
split-finance groups delete --group "$GROUP" --yes --revision "$REVISION"
split-finance members remove --group "$GROUP" --member "$JO"        # archive: keeps history, out of new splits
split-finance members remove --group "$GROUP" --member "$JO" --mode delete   # only with no expenses
split-finance members remove --group "$GROUP" --member "$JO" --mode restore
split-finance invites list --group "$GROUP"
split-finance invites revoke --group "$GROUP" --invite "$INVITE_ID"
split-finance expenses add --group "$GROUP" --title Hotel --amount 300 --payer "$ALEX" \
  --payers '[{"member":"'$ALEX'","amount":"200.00"},{"member":"'$MAYA'","amount":"100.00"}]'
split-finance expenses show --group "$GROUP" --expense "$EXPENSE"   # payers, splits, FX, items, photos, comments
split-finance expenses like --group "$GROUP" --expense "$EXPENSE"
split-finance comments add --group "$GROUP" --expense "$EXPENSE" --text "I had the wine"
split-finance comments list --group "$GROUP" --expense "$EXPENSE"
split-finance receipts add --group "$GROUP" --expense "$EXPENSE" --photo receipt.heic
split-finance receipts get --group "$GROUP" --expense "$EXPENSE" --photo "$PHOTO_ID" --out receipt.jpg
split-finance groups export --group "$GROUP" --out lisbon.csv                     # one row per expense
split-finance groups export --group "$GROUP" --format summary --out summary.csv   # paid, share, net, transfers
split-finance groups export --group "$GROUP" --format json --out lisbon.json      # everything
split-finance settlements pending --group "$GROUP"
split-finance settlements respond --group "$GROUP" --settlement "$PAYMENT" --action approve
split-finance profile avatar --avatar preset:ocean
```

Use `--format` to select what an export file contains. The [Ledgerly export contract](../docs/LEDGERLY_EXPORT.md) describes the accounting fields in the JSON format and includes a fictional trip example. With `--json --out`, the CLI writes the selected format to disk and prints a JSON object with the saved path.

To delete a group in a terminal, `--yes` prompts you to type its name. For scripts and MCP, pass the revision from the preview as well. Reported payments count immediately. The recipient or the active group creator can approve a pending report with `approve` or reverse it with `decline`. The first decision is final and appears in group activity.

For a foreign expense, pass `--charged-amount 24.37` to `split-finance expenses add` or
`split-finance expenses edit` to use the actual card total in the settlement currency.
Pass `--charged-amount none` on edit to return to rate conversion. MCP uses
`chargedAmount` for the same option.

### Split a stay by nights

Supply whole-night counts in participant order. Add spread dates to put lodging costs on the nights people stayed. The start is inclusive and the end is exclusive. Plain night counts begin on the first day. Set dates for individual travelers with `--stays` and pass counts in participant order for anyone without dates.

```sh
split-finance expenses add --group GROUP --title "Palermo Airbnb" --amount 1094.60 --payer ALEX \
  --mode nights --participants '["ALEX","MAYA","HARRIS","SAM"]' --values '["3","3","3","4"]' \
  --spread-start 2026-11-12 --spread-end 2026-11-16
split-finance groups daily --group GROUP --member SAM
```

The daily report shows expense shares and refund credits in their original currencies. The corresponding MCP tools are `expenses_add` and `groups_daily`.

To edit a dated stay, pass e.g. `--stays '[{"member":"SAM","start":"2026-11-13","end":"2026-11-16"}]'` to `split-finance expenses edit`. Omitted people retain their dates. An object with only a member ID switches that person back to a night count.

Run `split-finance groups daily --group GROUP --member SAM --currency USD` for home currency totals. Currency codes are explicit on the CLI and MCP. Omit the option to keep original currencies.

### Importing Splitwise exports

The CLI uses the same CSV parser as the web importer. It accepts localized exports, friend exports, and files with multiple supported currencies.

```sh
split-finance import splitwise --file trip.csv
split-finance import splitwise --file trip.csv --me Harris --preview
split-finance import splitwise --file trip.csv --me Harris --yes --revision "$IMPORT_REVISION"
```

First find your name in the CSV. Use `--preview` to check the destination, dates, currencies, and how each person maps to a Split member. Pass `--group ID` to import into an existing group. Use `--mapping '{"Maya":"MEMBER_ID"}'` to link another person to a member in that group. Unmapped people become placeholders. If the preview suggests matches, review them and pass the ones you want in `--mapping`.

A single-file import returns its plan and revision. Confirm with `--yes --revision VALUE`. Repeat `--file` to preview several exports with the same options. Confirm each file separately with its own revision.

## Shared group settings

```sh
split-finance groups default split --group GROUP_ID --participants '["MEMBER_A","MEMBER_B"]' --weights '[2,1]'
split-finance groups rate --group GROUP_ID --currency USD --rate 1039.5
split-finance profile payment --methods '[{"platform":"Wise","handle":"@alex","preferred":true}]'
split-finance members payment --group GROUP_ID --methods '[{"platform":"Venmo","handle":"alex-a"}]'
split-finance members payment --group GROUP_ID --reset
split-finance expenses repeat --group GROUP_ID --expense EXPENSE_ID --cadence monthly
split-finance expenses handled --group GROUP_ID --expense EXPENSE_ID --state handled
split-finance expenses handled-response --group GROUP_ID --expense EXPENSE_ID
split-finance expenses handled-response --group GROUP_ID --expense EXPENSE_ID --report REPORT_ID --action approve
split-finance expenses add --group GROUP_ID --title Lunch --amount 12.00 --payer MEMBER_ID --currency USD --rate 1039.5
```

### Refunds, credits and pending expenses

```sh
split-finance refunds add --group GROUP_ID --expense EXPENSE_ID --amount 30.00                 # in proportion to shares
split-finance refunds add --group GROUP_ID --expense EXPENSE_ID --amount 33.33 --participants '["CAM_ID"]'
split-finance refunds add --group GROUP_ID --amount 10.00 --receiver ALEX_ID --participants '["BEA_ID"]' --title Overcharge
split-finance expenses add --group GROUP_ID --title Excursion --amount 100.00 --payer MEMBER_ID --pending --pendingNote "Cam may get a refund"
split-finance expenses pending --group GROUP_ID --expense EXPENSE_ID --note "Waiting on the ticket refund"
split-finance expenses resolve --group GROUP_ID --expense EXPENSE_ID --action confirm
split-finance expenses resolve --group GROUP_ID --expense EXPENSE_ID --action adjust --amount 66.67
split-finance expenses resolve --group GROUP_ID --expense EXPENSE_ID --action refund --amount 33.33 --participants '["CAM_ID"]'
```

A refund lowers the balance of whoever received the money and raises the balance of each person credited. A refund of an expense cannot exceed its amount or any one person's share. Pending expenses count toward balances; `balances` also returns `confirmedNet` and the pending entries so you can see the balance without them, and `settle up` warns while entries are pending. See [docs/REFUNDS_AND_PENDING.md](../docs/REFUNDS_AND_PENDING.md).

Exchange rates use group currency units per one unit of foreign currency. Pass `--rate none` to clear the trip rate. Account payment methods apply to groups without an override. `members payment --reset` restores the account methods for that group. `expenses handled` keeps an expense in spending and export totals and removes it from outstanding balances and suggested transfers. The matching MCP tools use underscores in place of spaces.

## Receipts, claims and spending

Connected MCP clients discover the same receipt tools from the Worker, including through a local `split-finance mcp` bridge.

```sh
split-finance groups breakdown --group GROUP_ID
split-finance groups breakdown --group GROUP_ID --member MEMBER_ID
split-finance items open --group GROUP_ID
split-finance items list --group GROUP_ID --expense EXPENSE_ID
split-finance items claim --group GROUP_ID --expense EXPENSE_ID --item ITEM_ID
split-finance items claim --group GROUP_ID --expense EXPENSE_ID --item ITEM_ID --member MEMBER_ID --share 0.5
split-finance items assign --group GROUP_ID --expense EXPENSE_ID --item ITEM_ID --participants '["A","B"]' --shares '[2,1]'
split-finance items claim --group GROUP_ID --expense EXPENSE_ID --item ITEM_ID --member MEMBER_ID --action remove
split-finance receipts reopen --group GROUP_ID --expense EXPENSE_ID
split-finance receipts people --group GROUP_ID --expense EXPENSE_ID --add '["MEMBER_ID"]'
split-finance items close --group GROUP_ID --expense EXPENSE_ID --participants '["MEMBER_ID"]'
split-finance receipts list --group GROUP_ID --expense EXPENSE_ID   # { expense, title, receiptIDs }
split-finance receipts get --group GROUP_ID --expense EXPENSE_ID --photo PHOTO_ID
split-finance receipts upload --group GROUP_ID --photo receipt.jpg --note "Taxi"   # to the group inbox
split-finance receipts inbox --group GROUP_ID
split-finance receipts pair --group GROUP_ID --photo RECEIPT_ID --expense EXPENSE_ID
split-finance receipts move --group GROUP_ID --expense EXPENSE_ID --photo RECEIPT_ID --to OTHER_EXPENSE_ID   # or --to inbox
split-finance receipts delete --group GROUP_ID --photo RECEIPT_ID
split-finance items report --group GROUP_ID [--member MEMBER_ID]   # who consumed what, with tax and tip
```

Claim defaults to adding yourself. Pass a group member ID to add a second claimant or act for a placeholder. Close defaults to everyone for the remaining purchases. Each group report keeps currencies separate, includes member expense IDs, and returns full expense detail when filtered by member. The CLI returns JPEG content as base64 JSON. MCP returns JPEG image content. Take or select and review receipt photos in the iOS app. `expenses add` accepts a category and equal, exact, percent or shares allocation.

### Upload a receipt from an assistant

An assistant that can read the photo can preview the expense with its receipt attached, then repeat the command with `--yes --revision VALUE` to save it. Items with `memberIDs` are assigned on upload; items without them stay open for the group to claim. `shares` are multipliers in `memberIDs` order, so `[2,1]` means the first person had two of three. `--photo` accepts JPEG, HEIC or PNG (up to four) and converts and shrinks each to the 240 KiB JPEG limit. A receipt closes automatically once every item is assigned. Unassigning an item reopens it, and the payer can still run `items close` to assign the remaining items.

Homebrew installs ImageMagick with Split. If you installed the CLI another way, install [ImageMagick with HEIC support](https://imagemagick.org/download/) and make sure `magick` is on PATH. Linux also supports the ImageMagick 6 `convert` command, and macOS can fall back to the built-in `sips` command. On Windows, run `node bin/split-finance` from the extracted CLI directory.

```sh
split-finance expenses add --group GROUP_ID --payer MEMBER_ID --title "Don Julio" --date 2026-11-14 \
  --photo receipt.heic \
  --bill '{"items":[{"title":"Malbec","amount":"48.00","memberIDs":["A","B","C"]},{"title":"Empanadas","amount":"18.00","memberIDs":["A","D"],"shares":[2,1]},{"title":"Flan","amount":"12.00"}],"tax":"14.00","tip":"28.00"}'
```

`items list` returns every item with its ID, gross amount including tax and tip, claimants and shares. `items assign` replaces an item's claimants in one call; `items claim --share` adds one person with a partial share.

## MCP clients

Sign in on the computer running the client. Use the absolute path from `command -v split-finance` and verify it with `--version`. The examples below use the default Apple silicon Homebrew path.

**Claude Desktop** (`claude_desktop_config.json`) and **Cursor** (`~/.cursor/mcp.json`) accept the same stdio configuration.

```json
{
  "mcpServers": {
    "split": {
      "command": "/opt/homebrew/bin/split-finance",
      "args": ["mcp"]
    }
  }
}
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.split]
command = "/opt/homebrew/bin/split-finance"
args = ["mcp"]
```

**Claude Code**: `claude mcp add split -- "$(command -v split-finance)" mcp`.

Restart the client and request `groups_list`. Through the local `split-finance mcp` server, `photos` may be absolute file paths. The bridge converts HEIC/PNG and shrinks them before upload. For each tool with a revision argument, show the preview and then send `yes: true` and its `revision` after confirmation.

**Remote MCP** uses Streamable HTTP at `https://split-api.yoinklabs.dev/mcp`. Create a token in **AI & CLI → Manage access** in the Split web app. Configure the client to send `Authorization: Bearer <token>`. Revoke the token from the same page. For example, Codex can read the token from its process environment.

```toml
[mcp_servers.split]
url = "https://split-api.yoinklabs.dev/mcp"
bearer_token_env_var = "SPLIT_TOKEN"
```

Choose one transport per server entry. The Worker handles each request independently with JSON responses. Stdio forwards MCP messages to that endpoint and reads the same credentials as the CLI.

## Build and release

From a checkout use `cli/bin/split-finance`. The launcher lives under `cli/bin` so it can coexist with the `Split/` app directory on case-insensitive macOS volumes.

Changes to the CLI or its package on `main` trigger a patch release after the CLI tests pass. The workflow tags the source commit, embeds that version in the tarball, publishes it to Split and the Homebrew tap, and updates the formula with its SHA-256. For a planned minor or major release, set the matching version in `cli/release/version.json` and `cli/package.json` before merging.

The Split repository Actions secret `HOMEBREW_TAP_TOKEN` grants Contents write access to `yoink-labs/homebrew-tap`. To retry publishing a release, run **Release Split CLI** with its existing `split-vX.Y.Z` tag. The workflow verifies previously uploaded assets byte for byte and keeps the newest Homebrew formula in place.

```sh
node --test cli/test/*.test.mjs
npm ci --prefix worker
npm test --prefix worker
npm run typecheck --prefix worker
```

## Source and contributing

The CLI is part of the open-source [Split repository](https://github.com/yoink-labs/split) (MIT). Run it from a checkout with `cli/bin/split-finance`, and run its tests with `node --test cli/test/*.test.mjs`. See [CONTRIBUTING.md](../CONTRIBUTING.md).


### Combine or restore expenses

Use expense IDs from `split-finance expenses list --group GROUP` or matching rides from
`split-finance expenses suggestions --group GROUP`. Combine expenses in the same
currency and preserve every recorded payer and receipt photo.

```sh
split-finance expenses combine --group GROUP --expenses '["FIRST","SECOND"]'
split-finance expenses uncombine --group GROUP --expense COMBINED
split-finance expenses combination activity --group GROUP
```

The default is an equal split among active group members. Use `--participants`
to choose who shares and `--mode` and `--values` for a custom allocation.
The CLI shows the combined expense and asks before saving. Use `--dry-run` to
show the preview only, or `--yes --revision VALUE` to save a reviewed preview without a prompt. Redirected stdin defaults to a preview. The saved summary includes the new ID, and
`--json` returns the full expense.

In MCP, call `expenses_combine` to preview, then repeat with `yes: true` and the
preview's `revision` to save. MCP also exposes `expenses_uncombine`,
`expenses_suggestions`, and `expenses_combination_activity`.
