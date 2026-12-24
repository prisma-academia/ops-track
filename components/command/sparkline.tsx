/**
 * CMD-001: a small trend line for a KPI tile. Server-renderable SVG, no
 * library. Gaps (days with nothing reported) break the line. Decorative: the
 * tile states the figure in text, so the chart is hidden from screen readers.
 */
export function Sparkline({ values, className }: { values: (number | null)[]; className?: string }) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return null;
  const w = 100;
  const h = 24;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const x = (i: number) => (values.length === 1 ? w : (i / (values.length - 1)) * w);
  const y = (v: number) => h - 2 - ((v - min) / span) * (h - 4);
  const segments: string[] = [];
  let current = "";
  values.forEach((v, i) => {
    if (v === null) {
      if (current) segments.push(current);
      current = "";
      return;
    }
    current += `${current ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (current) segments.push(current);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true" focusable="false" className={className ?? "h-6 w-full"}>
      {segments.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      ))}
    </svg>
  );
}
