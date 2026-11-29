const chartColorCount = 10;
const categorySlots = new Map([
  ["Lodging", 0],
  ["Dining", 1],
  ["Flights", 2],
  ["Shopping", 3],
  ["Entertainment", 3],
  ["Transport", 4],
  ["Drinks", 5],
  ["Activities", 6],
  ["Groceries", 7],
  ["Rent & Utilities", 8],
  ["Other", 9],
]);

export function chartColor(index: number) {
  return `var(--chart-${index % chartColorCount + 1})`;
}

export function categoryChartColor(id: string) {
  const slot = categorySlots.get(id);
  if (slot !== undefined) return chartColor(slot);
  const hash = Array.from(id).reduce((value, char) => (Math.imul(value, 31) + char.charCodeAt(0)) >>> 0, 0);
  return chartColor(hash);
}
