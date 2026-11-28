#!/usr/bin/env bash
# Run against the demo in an owned, isolated ADE browser tab.
# Usage: bash scripts/qa/daily-costs-picker.sh TAB_ID [BASE_URL]
set -eu
tab=${1:?Pass an isolated ADE browser tab ID}
origin=${2:-http://127.0.0.1:5173}
browser() { ade browser "$1" --tab "$tab" "${@:2}" --text >/dev/null; }
scope='button[aria-label^="Daily costs for:"]'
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
  browser open "$origin/g/grp-ba-trip?tab=overview&demo=1"
  browser wait --selector '.overview-stack > [aria-labelledby="overview-owes-title"] + .daily-card'
  browser click --selector "$scope"
  browser click --selector '.picker-options button:nth-child(2)'
  browser wait --selector 'button[aria-label="Daily costs for: Harris"]'
  browser wait --text-match '$1,059.76'
done
