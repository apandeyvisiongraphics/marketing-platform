import type { ListValue } from "@platform/shared";

// Makes the code of a new list value from its name, like legacy ladd (line 3114): lowercase, other characters as "_",
// no "_" at either end, at most 24 characters, then the prefix ("at_" for activity types, legacy atadd). A name with no
// letters or digits gets a time-based code. When the code is taken, "_<count of values>" is added (brief decision 6).
export function makeListValueCode(name: string, values: ListValue[], prefix: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 24);
  const code = prefix + (slug || `v_${Date.now().toString(36)}`);
  return values.some((value) => value.id === code) ? `${code}_${values.length}` : code;
}
