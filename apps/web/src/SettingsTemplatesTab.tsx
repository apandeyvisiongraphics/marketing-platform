import type { Me, Settings, Template, TemplateUpdate } from "@platform/shared";
import { saveTemplate } from "./api";
import { TemplatePanel } from "./TemplatePanel";

// What "+ Add template" saves (legacy tadd, line 3126; brief decision 7).
const newTemplate: TemplateUpdate = { name: "New template", type: null, ms: [["Kick-off", 0], ["Review", 7], ["Done", 14]] };

// The Project templates tab of Settings (F44, legacy setTemplates, lines 3120-3126): a panel per template, then
// "+ Add template". Only the admin edits templates; others see them read-only without the button.
export function SettingsTemplatesTab({
  me,
  settings,
  onSave,
}: {
  me: Me;
  settings: Settings;
  onSave: (save: () => Promise<unknown>, message?: string) => void;
}) {
  const canEdit = me.role === "admin";

  // Saves one template's new name, default work type or milestones, with the legacy toast.
  function saveChanges(template: Template, changes: TemplateUpdate) {
    onSave(() => saveTemplate(me.user.id, template.id, changes), "Template saved");
  }

  // Adds a template with a new time-based code (legacy uid('tp')).
  function addTemplate() {
    onSave(() => saveTemplate(me.user.id, `tp_${Date.now().toString(36)}`, newTemplate), "Template added");
  }

  return (
    <>
      {settings.templates.map((template) => (
        <TemplatePanel
          key={template.id}
          template={template}
          workTypes={settings.workTypes}
          canEdit={canEdit}
          onChange={(changes) => saveChanges(template, changes)}
        />
      ))}
      {canEdit && (
        <button type="button" className="btn" onClick={addTemplate}>
          + Add template
        </button>
      )}
    </>
  );
}
