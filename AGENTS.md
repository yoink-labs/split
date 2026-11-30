# Agent guide

This is a Yoink Labs repo. Before touching the backend, auth, email,
analytics, payments, secrets, deploys or anything that could cost money, read
[`.agents/skills/yoink-labs/SKILL.md`](.agents/skills/yoink-labs/SKILL.md).
It explains what Yoink Labs is, the shared stack, naming, secret names and
the deploy and cost rules. App-specific details are in the README.

Split specifics:

- Money is integer minor units (cents). Allocations use largest remainder and
  must stay exact to the cent; never use floating point for amounts.
- The Worker in `worker/` is the security boundary. Every query checks group
  membership; add a Worker test for any new route or permission.
- `project.yml` is the source of truth for the Xcode project. Run
  `xcodegen generate` after adding files.
- Code adapted from another project must be MIT, Apache 2.0 or BSD and listed
  in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) with its license text in
  `docs/licenses/`.
- Before a PR: `npm run typecheck --prefix worker`, `npm test --prefix worker`
  and `node --test cli/test/*.test.mjs`. See [CONTRIBUTING.md](CONTRIBUTING.md).
- Merging to `main` deploys the Worker and web app through Workers Builds,
  which runs `scripts/deploy-worker.sh`. TestFlight uploads are manual, to
  Yoink Internal only: follow [docs/TESTFLIGHT.md](docs/TESTFLIGHT.md), and use
  its API key / automatic signing fallback when the Undrift certificate or
  `asc --profile default` is missing.
  Migrations must be additive;
  `scripts/check-migrations.mjs` blocks destructive SQL unless a person adds
  `-- allow-destructive: <reason>`.


## Dev loop

Every lane follows the same loop. Each stage is a skill in `.agents/skills/`
(`.claude/skills` points at the same folder):

`/context` → work → `/quality` → `/test` → `/ship`

- **/context** — lane primer: reads this file, the Yoink Labs skill and only
  the docs for the area the lane touches; reports what is in flight.
- **/quality** — opens the PR first, reviews correctness/security and
  maintainability, fixes every verified finding, harvests CI and review bots.
- **/test** — keeps the suite small and truthful; adds a test only for a
  critical path; checks the Sentry/PostHog rules; harvests again.
- **/ship** — polls, fixes and merges the PR into `main` automatically as soon as checks pass (no human approval step).

**"Run the dev loop"** means: invoke `/quality`, then `/test`, then `/ship`,
in order, without stopping unless there is a real blocker.

**Merging to `main` ships to TestFlight.** The Yoink TestFlight workflow bumps
only the build number, keeps `MARKETING_VERSION`, uploads, and hands the build
to the internal and external groups. Never change `MARKETING_VERSION` or the
build number in a lane, and never submit for App Store review.

Utilities: `/audit` (hunt bugs in what you just did), `/finalize` (full local
CI before a push).
