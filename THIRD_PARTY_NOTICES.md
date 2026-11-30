# Third-party notices

Split is licensed under the [MIT License](LICENSE). Split adapts the following permissively licensed work. The linked license files retain the upstream notices. Changes in Split include Swift implementations, integer-cent accounting, authenticated D1 writes, deterministic import IDs and integration with Split group identities.

| Project and revision | Use in Split | License and copyright |
| --- | --- | --- |
| [ManaWG](https://github.com/Abuarchiv/manawg/tree/57cf9989e0667daa82416ab4827f269358236c85/apps/web/src/features/expenses) | Adapted the Splitwise net-column recovery and CSV format detection for Split’s Swift importer. Split rejects ambiguous allocations and preserves original currencies. | [Apache License 2.0](docs/licenses/manawg.txt) |
| [ShareTab](https://github.com/sw-carlos-cristobal/sharetab/tree/3c3cc4b483bd91e004c48408f871d8e1d7bb0555) | The amount-ordered settlement fallback follows ShareTab’s stable debtor and creditor ordering. Adapted the receipt claim draft model to merge changed selections by stable member ID. | [MIT](docs/licenses/sharetab.txt), copyright 2025–2026 ShareTab Contributors |
| [Spliit](https://github.com/spliit-app/spliit/blob/f293974bb3f0da063c1ced76a4abeb48eddee1e3/src/lib/recurrence.ts) | Adapted UTC recurrence with anchored month-end and leap-year handling for the Worker. | [MIT](docs/licenses/spliit.txt), copyright 2023 Sebastien Castiel |
| [Split Pro](https://github.com/oss-apps/split-pro/blob/7f48b6615944859869ca3bf25f4abc1671047413/src/lib/defaultSplit.ts) | Group split defaults and per-member weights informed Split’s shared defaults. | [MIT](docs/licenses/split-pro.txt), copyright 2024 OSS Apps |

Agent design guidance (instructions for coding agents, not shipped in the app) is vendored under `.agents/skills/`:

| Project and revision | Use in Split | License and copyright |
| --- | --- | --- |
| [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/tree/434b7f91364665f2f733b310ec54809bf8f37937) | Unmodified interface review checklist with a local skill entry point for accessibility, responsive layouts and interaction design. | [MIT](docs/licenses/vercel-web-interface-guidelines.txt), copyright 2025 Vercel Labs |
| [anthropics/skills `frontend-design`](https://github.com/anthropics/skills/tree/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f/skills/frontend-design) | Web design direction for the 0.7 UI consistency pass. Copied unmodified to `.agents/skills/frontend-design/`. | [Apache License 2.0](docs/licenses/anthropic-frontend-design.txt), © Anthropic |
| [twostraws/SwiftUI-Agent-Skill `swiftui-pro`](https://github.com/twostraws/SwiftUI-Agent-Skill/tree/f2920b63995263f57b3e198674e89a602efba6d2/swiftui-pro) | SwiftUI and Apple Human Interface Guidelines review rules (design tokens, 44 pt targets, `ContentUnavailableView`, toolbar labels). `SKILL.md` and `references/` copied unmodified to `.agents/skills/swiftui-pro/`. | [MIT](docs/licenses/swiftui-pro.txt), copyright 2026 Paul Hudson |

The iOS app links the [Sentry Cocoa SDK 9.36.0](https://github.com/getsentry/sentry-cocoa/tree/9.36.0) for crash and error reporting, under the [MIT License](docs/licenses/sentry-cocoa.txt), copyright 2015 Sentry. It is unmodified and only runs in TestFlight builds when the user leaves “Send crash reports” on.

Historical exchange-rate data comes from [Frankfurter v2](https://frankfurter.dev/). Argentine peso lookups request the Banco Central de la República Argentina provider. Each converted expense retains its source and effective date.

The web client uses React, React DOM, Scheduler and React Router under MIT licenses. Clerk hosts the MIT-licensed ClerkJS sign-in client. The browser distribution includes the applicable [web notices](web/public/NOTICE.txt).

The web PDF download uses [pdfmake](https://github.com/bpampuch/pdfmake) under the MIT license and embeds [Roboto](https://github.com/googlefonts/roboto-3-classic) under the SIL Open Font License 1.1. Both licenses are included in the [web notices](web/public/NOTICE.txt).

The web receipt reader loads [Tesseract.js 7.0.0](https://github.com/naptha/tesseract.js/tree/v7.0.0), Tesseract.js Core, and the [English Tesseract model](https://github.com/tesseract-ocr/tessdata_best) on demand. The OCR engine and model are available under the [Apache License 2.0](docs/licenses/tesseract.txt).

## Payment platform icons

Brand SVG artwork from [Simple Icons](https://github.com/simple-icons/simple-icons/tree/801eaab5b70f4933137069397ebbd2ce5f9ad56e)
is included under [CC0 1.0](docs/licenses/simple-icons-CC0-1.0.txt).
The marks identify the corresponding payment providers. Trademark rights remain with their owners.
