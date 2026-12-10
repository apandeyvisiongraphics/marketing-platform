import { useRef, useState } from "react";
import type { ListValue, ListValueUpdate } from "@platform/shared";
import { saveListValue } from "./api";
import { makeListValueCode } from "./listValueCode";
import { activityAreas } from "./options";

// The work area a type belongs to; a type without a known area goes under Other (legacy areaOf, line 4243).
type Area = NonNullable<ListValueUpdate["area"]>;

// Reads the area of an activity type, Other when it has none or an unknown one.
function findArea(activityType: ListValue): Area {
  return (activityAreas.some((area) => area.code === activityType.area) ? activityType.area : "other") as Area;
}

// Lists the areas as options for an Area select.
function areaOptions() {
  return activityAreas.map((area) => (
    <option key={area.code} value={area.code}>
      {area.label}
    </option>
  ));
}

// The Activity types panel at the top of the Lists tab (legacy setActTypes, line 4513): the types grouped by area, each
// with its Name and Area, "id: <code>" and "Hide" / "Use again", and an add row with its area. Admins and Operations edit
// it (legacy isOps); others see the fields disabled, no buttons and who edits the list.
export function ActivityTypesPanel({
  userId,
  activityTypes,
  canEdit,
  onSave,
}: {
  userId: number;
  activityTypes: ListValue[];
  canEdit: boolean;
  onSave: (save: () => Promise<unknown>, message?: string) => void;
}) {
  const [newName, setNewName] = useState("");
  const [newArea, setNewArea] = useState<Area>("content");
  const nameFields = useRef<Record<string, HTMLInputElement | null>>({});
  const inUse = activityTypes.filter((activityType) => !activityType.hidden).length;

  // Reads the name in a row's Name field, so a rename not yet reloaded is never sent back as the old name.
  function readCurrentName(activityType: ListValue): string {
    return nameFields.current[activityType.id]?.value.trim() || activityType.name;
  }

  // Saves one change of a type; the row's current name always goes along, as the server needs it.
  function saveType(activityType: ListValue, changes: Partial<ListValueUpdate>, message?: string) {
    onSave(() => saveListValue(userId, "activityTypes", activityType.id, { name: readCurrentName(activityType), ...changes }), message);
  }

  // Hides a type or brings it back, with the legacy toast.
  function toggleHidden(activityType: ListValue) {
    saveType(activityType, { hidden: !activityType.hidden }, `${readCurrentName(activityType)} ${activityType.hidden ? "back in use" : "hidden"}`);
  }

  // Saves the name typed in a row when the field is left. An empty name puts the saved one back (legacy atset).
  function saveName(activityType: ListValue, nameField: HTMLInputElement) {
    const name = nameField.value.trim();
    if (!name) nameField.value = activityType.name;
    if (name && name !== activityType.name) saveType(activityType, { name });
  }

  // Moves a type to another area, with the legacy toast "<name> moved to <area>".
  function saveArea(activityType: ListValue, area: Area) {
    const areaLabel = activityAreas.find((each) => each.code === area)!.label;
    saveType(activityType, { area }, `${readCurrentName(activityType)} moved to ${areaLabel}`);
  }

  // Adds the typed name in the chosen area with an "at_" code made from it, and empties the field (legacy atadd).
  function addType() {
    const name = newName.trim();
    if (!name) return;
    const code = makeListValueCode(name, activityTypes, "at_");
    onSave(() => saveListValue(userId, "activityTypes", code, { name, area: newArea }), `${name} added`);
    setNewName("");
  }

  return (
    <section className="panel settings-panel" aria-label="Activity types">
      <h3 className="panel-heading">
        Activity types{" "}
        <small className="muted">
          {inUse} in use · counted on the Output dashboard{canEdit ? "" : " · Priyanka or Amit edits this list"}
        </small>
      </h3>
      {activityAreas.map((area) => {
        const group = activityTypes.filter((activityType) => findArea(activityType) === area.code);
        return (
          group.length > 0 && (
            <div key={area.code}>
              <h4 className="settings-group-heading">{area.label}</h4>
              <ul className="settings-list">
                {group.map((activityType) => (
                  <li key={activityType.id} className={activityType.hidden ? "settings-row hidden-value" : "settings-row"}>
                    <input
                      key={activityType.name}
                      ref={(field) => {
                        nameFields.current[activityType.id] = field;
                      }}
                      type="text"
                      aria-label="Name"
                      defaultValue={activityType.name}
                      disabled={!canEdit}
                      onBlur={(event) => saveName(activityType, event.target)}
                    />
                    <select aria-label="Area" value={findArea(activityType)} disabled={!canEdit} onChange={(event) => saveArea(activityType, event.target.value as Area)}>
                      {areaOptions()}
                    </select>
                    <span className="settings-code">id: {activityType.id}</span>
                    {canEdit && (
                      <button type="button" className="link-button" onClick={() => toggleHidden(activityType)}>
                        {activityType.hidden ? "Use again" : "Hide"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )
        );
      })}
      {canEdit && (
        <div className="add-row settings-add-row">
          <input
            type="text"
            aria-label="Add an activity type"
            placeholder="Add an activity type (e.g. Social post · Pinterest)"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <select aria-label="Area" value={newArea} onChange={(event) => setNewArea(event.target.value as Area)}>
            {areaOptions()}
          </select>
          <button type="button" className="btn sm" onClick={addType}>
            Add
          </button>
        </div>
      )}
      <p className="muted settings-note">Hiding keeps the type on existing cards and in past counts but removes it from new choices. Ids stay fixed.</p>
    </section>
  );
}
