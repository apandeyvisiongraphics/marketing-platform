import type { ListValue, Member } from "@platform/shared";

// Reads a select or text value as a code, null when it is empty ("not set" is null, spec section 5).
export function readCode(value: string): string | null {
  return value.trim() === "" ? null : value.trim();
}

// The activity type areas in the legacy order (legacy line 4227). A type without a known area goes under Other.
export const activityAreas = [
  { code: "content", label: "Content" },
  { code: "creative", label: "Creative" },
  { code: "website", label: "Website" },
  { code: "crm", label: "CRM" },
  { code: "seo", label: "SEO" },
  { code: "ads", label: "Paid ads" },
  { code: "other", label: "Other" },
];

// Gives the area code of an activity type, "other" when it has none or an unknown one (legacy areaOf, line 4243).
export function findActivityArea(activityType: ListValue): string {
  return activityAreas.some((area) => area.code === activityType.area) ? activityType.area! : "other";
}

// Lists a settings list as options, leaving out hidden values unless one is the current value (legacy opts()).
export function listOptions(values: ListValue[], current: string | null) {
  return values
    .filter((value) => !value.hidden || value.id === current)
    .map((value) => (
      <option key={value.id} value={value.id}>
        {value.name}
      </option>
    ));
}

// Lists the activity types grouped by area, like the legacy picker (legacy atOpts, line 4247).
export function activityTypeOptions(activityTypes: ListValue[], current: string | null) {
  const visible = activityTypes.filter((type) => !type.hidden || type.id === current);
  const knownAreas = activityAreas.map((area) => area.code);
  return activityAreas.map((area) => {
    const group = visible.filter((type) => (knownAreas.includes(type.area ?? "") ? type.area : "other") === area.code);
    return (
      group.length > 0 && (
        <optgroup key={area.code} label={area.label}>
          {listOptions(group, current)}
        </optgroup>
      )
    );
  });
}

// Lists the active members as options, plus the current one if they were removed from the team (legacy memOpts).
// Managers stay in, as legacy memOpts uses members(true); the helper picker leaves them out before calling this.
export function memberOptions(members: Member[], current: number | null) {
  return members
    .filter((member) => member.active || member.id === current)
    .map((member) => (
      <option key={member.id} value={member.id}>
        {member.name}
      </option>
    ));
}
