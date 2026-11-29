import { CATEGORIES } from "./categories";

const categorySlots = new Map(CATEGORIES.map(({ id }, index) => [id, index]));

export function chartColor(index: number) {
  return `var(--chart-${index % CATEGORIES.length + 1})`;
}

export function categoryChartColor(id: string) {
  const slot = categorySlots.get(id);
  if (slot !== undefined) return chartColor(slot);
  const hash = Array.from(id).reduce((value, char) => (Math.imul(value, 31) + char.charCodeAt(0)) >>> 0, 0);
  return chartColor(hash);
}
