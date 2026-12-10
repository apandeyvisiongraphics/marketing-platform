import type { ListValue, Member, Output, OutputQuery } from "@platform/shared";
import { activityAreas, findActivityArea } from "./options";

// One column of the matrix: a member id or brand code ("none" for No owner / No brand) and its heading.
export type OutputColumn = { key: string; label: string };

// One row of the matrix (legacy outMatrix, line 4380): an area heading, or an activity type, an area total, "No
// activity type" or "All activities" with its count per column key and its total. id is what a drill-down selects.
export type OutputMatrixRow =
  | { kind: "area"; label: string }
  | { kind: "type" | "sub" | "total"; id: string; label: string; counts: Record<string, number>; total: number; isUntagged: boolean };

// Lists the members in the team's order: by their order, then by name (legacy members, line 1270).
function sortMembers(members: Member[]): Member[] {
  return [...members].sort((first, second) => first.order - second.order || first.name.localeCompare(second.name));
}

// Lists the matrix columns (legacy outCols, line 4371). By brand: the brands in use (every brand that is not hidden
// with "Show every activity type"), then other brand codes in the counts, then "No brand". By person: every active
// member, then other members with counted work, then "No owner".
export function buildOutputColumns(
  rows: Output["rows"],
  by: OutputQuery["by"],
  showAll: boolean,
  members: Member[],
  brands: ListValue[],
): OutputColumn[] {
  const keys = new Set(rows.map((row) => row.key));
  const columns: OutputColumn[] =
    by === "brand"
      ? brands.filter((brand) => !brand.hidden && (showAll || keys.has(brand.id))).map((brand) => ({ key: brand.id, label: brand.name }))
      : sortMembers(members.filter((member) => member.active)).map((member) => ({ key: String(member.id), label: member.name }));
  for (const key of keys) {
    if (key === "none" || columns.some((column) => column.key === key)) continue;
    const label = by === "brand" ? (brands.find((brand) => brand.id === key)?.name ?? key) : members.find((member) => String(member.id) === key)?.name;
    if (label !== undefined) columns.push({ key, label });
  }
  if (keys.has("none")) columns.push({ key: "none", label: by === "brand" ? "No brand" : "No owner" });
  return columns;
}

// Builds the matrix rows from the counts (legacy outMatrix, line 4380): per area, its heading, its activity types
// (hidden ones only when counted; types with nothing only with "Show every activity type") and "<Area> total"; then
// "Not tagged" with "No activity type" when untagged work was counted; then "All activities".
export function buildOutputMatrix(rows: Output["rows"], activityTypes: ListValue[], showAll: boolean): OutputMatrixRow[] {
  // Finds the activity type of a row's code, undefined when it has none or the list does not know it.
  const findType = (actType: string) => activityTypes.find((activityType) => activityType.id === actType);
  // Sums the counts of the rows whose activity type passes a test, per column key and in all.
  const sumCounts = (passes: (actType: string) => boolean) => {
    const counts: Record<string, number> = {};
    let total = 0;
    for (const row of rows.filter((each) => passes(each.actType))) {
      counts[row.key] = (counts[row.key] ?? 0) + row.count;
      total += row.count;
    }
    return { counts, total };
  };
  const matrix: OutputMatrixRow[] = [];
  for (const area of activityAreas) {
    const areaTypes = activityTypes.filter(
      (activityType) => findActivityArea(activityType) === area.code && (!activityType.hidden || rows.some((row) => row.actType === activityType.id)),
    );
    const typeRows = areaTypes
      .map((activityType) => ({ kind: "type" as const, id: activityType.id, label: activityType.name, ...sumCounts((actType) => actType === activityType.id), isUntagged: false }))
      .filter((row) => showAll || row.total > 0);
    const areaTotal = sumCounts((actType) => {
      const activityType = findType(actType);
      return !!activityType && findActivityArea(activityType) === area.code;
    });
    if (typeRows.length === 0 || (!showAll && areaTotal.total === 0)) continue;
    matrix.push({ kind: "area", label: area.label }, ...typeRows, { kind: "sub", id: `area:${area.code}`, label: `${area.label} total`, ...areaTotal, isUntagged: false });
  }
  const untagged = sumCounts((actType) => !findType(actType));
  if (untagged.total > 0) {
    matrix.push({ kind: "area", label: "Not tagged" }, { kind: "type", id: "_none", label: "No activity type", ...untagged, isUntagged: true });
  }
  matrix.push({ kind: "total", id: "*", label: "All activities", ...sumCounts(() => true), isUntagged: false });
  return matrix;
}

// Names a drill-down's activity type (legacy outDrill, line 4458): "All activities", "No activity type",
// "<Area> total" or the type's name.
export function describeSelectedType(typeId: string, activityTypes: ListValue[]): string {
  if (typeId === "*") return "All activities";
  if (typeId.startsWith("area:")) return `${activityAreas.find((area) => area.code === typeId.slice(5))?.label ?? "Other"} total`;
  return activityTypes.find((activityType) => activityType.id === typeId)?.name ?? "No activity type";
}

// Names a drill-down's column (legacy outDrill, line 4459): "everyone" or "all brands", "no owner" or "no brand",
// or the member's or brand's name.
export function describeSelectedColumn(columnKey: string, by: OutputQuery["by"], members: Member[], brands: ListValue[]): string {
  if (columnKey === "*") return by === "brand" ? "all brands" : "everyone";
  if (columnKey === "none") return by === "brand" ? "no brand" : "no owner";
  if (by === "brand") return brands.find((brand) => brand.id === columnKey)?.name ?? columnKey;
  return members.find((member) => String(member.id) === columnKey)?.name ?? "No owner";
}
