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

  // Saves the name when the field is left and it changed. An empty name puts the saved one back.
  function saveName(nameField: HTMLInputElement) {
    const name = nameField.value.trim();
    if (!name) nameField.value = template.name;
    if (name && name !== template.name) onChange({ name, type: template.type, ms: template.ms });
  }

  // Saves the milestone lines when the field is left and they read differently from the saved ones.
  function saveMilestones(text: string) {
    const milestones = parseMilestones(text);
    if (formatMilestones(milestones) !== savedMilestones) onChange({ name: template.name, type: template.type, ms: milestones });
  }

  return (
    <section className="panel settings-panel">
      <h3 className="panel-heading">
        {template.name} <small className="muted">{template.ms.length} milestones</small>
      </h3>
      <div className="field-grid two">
        <label className="field">
          Name
          <input key={template.name} type="text" defaultValue={template.name} disabled={!canEdit} onBlur={(event) => saveName(event.target)} />
        </label>
        <label className="field">
          Default work type
          <select
            value={template.type ?? ""}
            disabled={!canEdit}
            onChange={(event) => onChange({ name: template.name, type: readCode(event.target.value), ms: template.ms })}
          >
            <option value="">None</option>
            {listOptions(workTypes, template.type)}
          </select>
        </label>
        <label className="field full">
          Milestones · one per line as "Name | days after start"
          <textarea
            key={savedMilestones}
            rows={Math.max(3, template.ms.length)}
            defaultValue={savedMilestones}
            disabled={!canEdit}
            onBlur={(event) => saveMilestones(event.target.value)}
          />
        </label>
      </div>
    </section>
  );
}
