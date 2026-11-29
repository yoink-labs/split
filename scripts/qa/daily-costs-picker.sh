#!/usr/bin/env bash
# Run against the demo in an owned, isolated ADE browser tab.
# Usage: bash scripts/qa/daily-costs-picker.sh TAB_ID [BASE_URL]
set -eu
tab=${1:?Pass an isolated ADE browser tab ID}
origin=${2:-http://127.0.0.1:5173}
browser() { ade browser "$1" --tab "$tab" "${@:2}" --text >/dev/null; }
scope='button[aria-label^="Daily costs for:"]'
basis='.daily-card [aria-label="Daily cost basis"]'
check_alex_costs() {
  browser click --selector "$scope"
  browser click --selector '.picker-options button:nth-child(4)'
  browser wait --selector 'button[aria-label="Daily costs for: Alex Rivera"]'
  browser wait --selector "$basis button:first-child[aria-pressed=true]"
  browser wait --text-match '$541.40'
  browser wait --text-match 'Lodging $252.60'
  browser click --selector '.daily-column[aria-label="Fri, Nov 13, $84.20"]'
  browser wait --selector '.daily-detail .daily-expense'
  # Keyboard activation also works when the chart scrolls under the mobile header.
  browser press --selector "$basis button:last-child" Enter
  browser wait --selector "$basis button:last-child[aria-pressed=true]"
  browser wait --text-match 'Flights $210.00'
  browser wait --selector '.daily-column[aria-pressed=true][aria-label="Fri, Nov 13, $0.00"]'
  browser wait --text-match 'No expenses on this day.'
  browser press --selector "$basis button:first-child" Enter
  browser wait --selector '.daily-column[aria-pressed=true][aria-label="Fri, Nov 13, $84.20"]'
}
for width in 1152 390; do
  browser emulate --width "$width" --height 820
  browser open "$origin/g/grp-ba-trip?tab=analytics&demo=1"
  browser wait --selector 'button[aria-label="Daily costs for: Whole group"]'
  browser press --selector "$scope" ArrowDown
  browser key Home
  browser key ArrowDown
  browser key Enter
  browser wait --selector 'button[aria-label="Daily costs for: Harris"]'
  browser wait --selector 'button[aria-label="View as: Harris"]'
  browser wait --text-match '$1,059.76'
  browser click --selector "$scope"
  browser click --selector '.picker-options button:nth-child(3)'
  browser wait --selector 'button[aria-label="View as: Maya Lin"]'
  browser click --selector 'button[aria-label="View as: Maya Lin"]'
  browser click --selector '.picker-options button:first-child'
  browser wait --selector 'button[aria-label="Daily costs for: Whole group"]'
  browser wait --text-match '$3,204.75'
  check_alex_costs
  browser wait --selector 'button[aria-label="View as: Alex Rivera"]'
  browser open "$origin/g/grp-ba-trip?tab=overview&demo=1"
  browser wait --selector '.overview-stack > [aria-labelledby="overview-owes-title"] + .daily-card'
  browser click --selector "$scope"
  browser click --selector '.picker-options button:nth-child(2)'
  browser wait --selector 'button[aria-label="Daily costs for: Harris"]'
  browser wait --text-match '$1,059.76'
  check_alex_costs
  browser press --selector "$scope" ArrowDown
  browser key Home
  browser key ArrowDown
  browser key Enter
  browser wait --selector 'button[aria-label="Daily costs for: Harris"]'
  browser press --selector 'button[aria-label="Chart currency: USD"]' ArrowDown
  browser key Home
  browser key Enter
  browser wait --selector 'button[aria-label="Chart currency: ARS"]'
  browser press --selector "$basis button:last-child" Enter
  browser wait --selector 'button[aria-label="Chart currency: ARS"]'
  browser wait --selector '.daily-card input[type=month][value="2026-11"]'
  browser wait --text-match 'Paid total · ARS · 0 days with activity'
done
