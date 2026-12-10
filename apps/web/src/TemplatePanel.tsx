import { useRef } from "react";
import type { ListValue, Template, TemplateUpdate } from "@platform/shared";
import { listOptions, readCode } from "./options";

// Writes the milestones one per line as "Name | days after start", as legacy shows them (line 3122).
function formatMilestones(milestones: Template["ms"]): string {
  return milestones.map(([name, days]) => `${name} | ${days}`).join("\n");
}

// Reads the milestone lines as legacy tset (line 3125): "Name | days", lines without a name dropped, days a whole
// number from 0 (missing or unreadable days are 0) (brief decision 7).
function parseMilestones(text: string): Template["ms"] {
  return text.split("\n").flatMap((line): Template["ms"] => {
    const [name, days] = line.split("|");
    return name.trim() ? [[name.trim(), Math.max(0, parseInt(days ?? "", 10) || 0)]] : [];
  });
}

// One project template on the Project templates tab (F44, legacy setTemplates, line 3120): the heading
// "<name> <n> milestones", then Name, Default work type and the milestone lines. Each field saves the whole template when
// it changes (the text fields when they are left). Someone who may not edit sees the fields disabled.
export function TemplatePanel({
  template,
  workTypes,
  canEdit,
  onChange,
}: {
  template: Template;
  workTypes: ListValue[];
  canEdit: boolean;
  onChange: (changes: TemplateUpdate) => void;
}) {
  const savedMilestones = formatMilestones(template.ms);
  const nameField = useRef<HTMLInputElement>(null);
  const typeField = useRef<HTMLSelectElement>(null);
  const milestonesField = useRef<HTMLTextAreaElement>(null);

  // Reads the three fields as they are now, so saving one field never sends back an older value of another that was
  // changed but not reloaded yet. An empty name counts as the saved name.
  function readCurrentTemplate(): TemplateUpdate {
    return {
      name: nameField.current!.value.trim() || template.name,
      type: readCode(typeField.current!.value),
      ms: parseMilestones(milestonesField.current!.value),
    };
  }

  // Saves the name when the field is left and it changed. An empty name puts the saved one back.
  function saveName() {
    if (!nameField.current!.value.trim()) nameField.current!.value = template.name;
    if (nameField.current!.value.trim() !== template.name) onChange(readCurrentTemplate());
  }

  // Saves the milestone lines when the field is left and they read differently from the saved ones.
  function saveMilestones() {
    if (formatMilestones(parseMilestones(milestonesField.current!.value)) !== savedMilestones) onChange(readCurrentTemplate());
  }

  return (
    <section className="panel settings-panel">
      <h3 className="panel-heading">
        {template.name} <small className="muted">{template.ms.length} milestones</small>
      </h3>
      <div className="field-grid two">
        <label className="field">
          Name
          <input key={template.name} ref={nameField} type="text" defaultValue={template.name} disabled={!canEdit} onBlur={saveName} />
        </label>
        <label className="field">
          Default work type
          <select
            key={template.type ?? ""}
            ref={typeField}
            defaultValue={template.type ?? ""}
            disabled={!canEdit}
            onChange={() => onChange(readCurrentTemplate())}
          >
            <option value="">None</option>
            {listOptions(workTypes, template.type)}
          </select>
        </label>
        <label className="field full">
          Milestones · one per line as "Name | days after start"
          <textarea
            key={savedMilestones}
            ref={milestonesField}
            rows={Math.max(3, template.ms.length)}
            defaultValue={savedMilestones}
            disabled={!canEdit}
            onBlur={saveMilestones}
          />
        </label>
      </div>
    </section>
  );
}
