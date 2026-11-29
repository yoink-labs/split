# Split web design foundation

The default workspace uses a white canvas (`#fff`), near-white tiles
(`#fcfcfc`), charcoal ink (`#333`), hairline rules (`#ebebeb`) and blue
actions (`#2563eb`). Dark mode uses a charcoal canvas and slightly raised
tiles. Green, red and amber communicate financial status. Saved theme and
palette preferences still apply. Inter with a system fallback sets the
13px baseline, and tabular figures align amounts.

Desktop uses a compact neutral sidebar, left-aligned headings, 6–8px corners,
and compact controls. Phones use the existing drawer and larger form fields
with 16px text. Shared cards, filters, tables, buttons and overlays inherit
the same surfaces, borders and blue keyboard focus.

Analytics places a thin, 74% inner and 92% outer radius ring beside a value
list. Each slice shares its light or dark hue with the list and hover or
focus detail. Activate a slice or its list button to inspect the matching
expenses. Narrow cards stack the ring above the list. Positive net amounts
size the slices. Zero and negative values stay signed and selectable in the
list. Keep calculations in integer cents and preserve the current date and
person filters, conversion state and original currencies in the ledger. Phase charts keep
Split’s existing attribution for expense entries. Category, person, time
and currency charts include refunds in their signed totals.

Use the same category colors and surfaces for group overview, daily costs,
spending over time and the personal dashboard. The chart palette uses
Finance’s blue, salmon, cyan, orange, teal, mustard, pink and olive, plus
stone and slate for Split’s remaining categories. Reference Finance UI at
`236e137` for visual direction. The seven reference files are unchanged
since `702b211`. Implement with Split's existing controls,
chart primitives and ledger.
