import { useRef, useState } from "react";
import type { ListName, ListValue, ListValueUpdate } from "@platform/shared";
import { saveListValue } from "./api";
import { makeListValueCode } from "./listValueCode";

// The colour a new value starts with (legacy ladd, line 3114).
const newValueColour = "#8e8e92";

// One settings list on the Lists tab (legacy setLists, line 3104): "<n> in use", a row per value with its Name, Colour and
// Website where the list has them, "id: <code>" and "Hide" / "Use again", and the "Add to <list>" row. Fields save when
// they are left. Someone who may not edit the list sees the fields disabled and no buttons (legacy ro()).
export function SettingsListPanel({
  userId,
  list,
  label,
  hasColour,
  hasDomain,
  values,
  canEdit,
  onSave,
}: {
  userId: number;
  list: ListName;
  label: string;
  hasColour: boolean;
  hasDomain: boolean;
  values: ListValue[];
  canEdit: boolean;
  onSave: (save: () => Promise<unknown>, message?: string) => void;
}) {
  const [newName, setNewName] = useState("");
  const nameFields = useRef<Record<string, HTMLInputElement | null>>({});
  const addLabel = `Add to ${label.toLowerCase()}`;

  // Reads the name in a row's Name field, so a rename not yet reloaded is never sent back as the old name.
  function readCurrentName(value: ListValue): string {
    return nameFields.current[value.id]?.value.trim() || value.name;
  }

  // Saves one change of a value; the row's current name always goes along, as the server needs it.
  function saveValue(value: ListValue, changes: Partial<ListValueUpdate>, message?: string) {
    onSave(() => saveListValue(userId, list, value.id, { name: readCurrentName(value), ...changes }), message);
  }

  // Hides a value or brings it back, with the legacy toast.
  function toggleHidden(value: ListValue) {
    saveValue(value, { hidden: !value.hidden }, `${readCurrentName(value)} ${value.hidden ? "back in use" : "hidden"}`);
  }

  // Saves the name typed in a row when the field is left. An empty name puts the saved one back (legacy atset).
  function saveName(value: ListValue, nameField: HTMLInputElement) {
    const name = nameField.value.trim();
    if (!name) nameField.value = value.name;
    if (name && name !== value.name) saveValue(value, { name });
  }

  // Saves the colour of a row when the field is left and it differs from the colour shown before.
  function saveColour(value: ListValue, color: string) {
    if (color.toLowerCase() !== (value.color ?? newValueColour).toLowerCase()) saveValue(value, { color });
  }

  // Saves the website of a row when the field is left and it changed; an empty field clears it.
  function saveDomain(value: ListValue, domain: string) {
    if (domain.trim() !== (value.domain ?? "")) saveValue(value, { domain: domain.trim() });
  }

  // Adds the typed name as a new value with a code made from it, and empties the field (legacy ladd).
  function addValue() {
    const name = newName.trim();
    if (!name) return;
    const code = makeListValueCode(name, values, "");
    onSave(() => saveListValue(userId, list, code, { name, ...(hasColour && { color: newValueColour }) }), `${name} added`);
    setNewName("");
  }

  return (
    <section className="panel settings-panel" aria-label={label}>
      <h3 className="panel-heading">
        {label} <small className="muted">{values.filter((value) => !value.hidden).length} in use</small>
      </h3>
      <ul className="settings-list">
        {values.map((value) => (
          <li key={value.id} className={value.hidden ? "settings-row hidden-value" : "settings-row"}>
            <input
              key={value.name}
              ref={(field) => {
                nameFields.current[value.id] = field;
              }}
              type="text"
              aria-label="Name"
              defaultValue={value.name}
              disabled={!canEdit}
              onBlur={(event) => saveName(value, event.target)}
            />
            {hasColour && (
              <input
                key={value.color}
                type="color"
                aria-label="Colour"
                defaultValue={value.color ?? newValueColour}
                disabled={!canEdit}
                onBlur={(event) => saveColour(value, event.target.value)}
              />
            )}
            {hasDomain && (
              <input
                key={value.domain}
                type="text"
                className="settings-domain"
                aria-label="Website"
                placeholder="domain.com"
                defaultValue={value.domain ?? ""}
                disabled={!canEdit}
                onBlur={(event) => saveDomain(value, event.target.value)}
              />
            )}
            <span className="settings-code">id: {value.id}</span>
            {canEdit && (
              <button type="button" className="link-button" onClick={() => toggleHidden(value)}>
                {value.hidden ? "Use again" : "Hide"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="add-row settings-add-row">
          <input type="text" aria-label={addLabel} placeholder={addLabel} value={newName} onChange={(event) => setNewName(event.target.value)} />
          <button type="button" className="btn sm" onClick={addValue}>
            Add
          </button>
        </div>
      )}
    </section>
  );
}
