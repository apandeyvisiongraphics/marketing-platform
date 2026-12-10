// The size of the trend line, as in the legacy page.
const width = 96;
const height = 26;

// The legacy trend line of a KPI row (legacy spark, line 2988): the months' values as a line with a dot on the last
// one, and the target as a dashed line. Fewer than two values show "—".
export function KpiSparkline({ values, target }: { values: (number | null)[]; target: number | null }) {
  const points = values.flatMap((value, index) => (value === null ? [] : [{ index, value }]));
  if (points.length < 2) return <span className="muted kpi-source">—</span>;
  const shown = [...points.map((point) => point.value), ...(target === null ? [] : [target])];
  let lowest = Math.min(...shown);
  let highest = Math.max(...shown);
  if (highest === lowest) {
    highest += 1;
    lowest -= 1;
  }

  // Places a month across the line's width.
  function findX(index: number): number {
    return 3 + (index / (values.length - 1)) * (width - 6);
  }

  // Places a value up the line's height.
  function findY(value: number): number {
    return height - 3 - ((value - lowest) / (highest - lowest)) * (height - 6);
  }

  const path = points.map((point, order) => `${order ? "L" : "M"}${findX(point.index).toFixed(1)} ${findY(point.value).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return (
    <svg className="kpi-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {target !== null && (
        <line x1="0" x2={width} y1={findY(target).toFixed(1)} y2={findY(target).toFixed(1)} stroke="var(--ink-3)" strokeDasharray="2 3" strokeWidth="1" />
      )}
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="1.8" />
      <circle cx={findX(last.index).toFixed(1)} cy={findY(last.value).toFixed(1)} r="2.8" fill="var(--accent)" />
    </svg>
  );
}
