import type { ListName, Me, Settings } from "@platform/shared";
import { ActivityTypesPanel } from "./ActivityTypesPanel";
import { SettingsListPanel } from "./SettingsListPanel";

// The lists in the legacy order with their legacy labels, and whether they have a colour and a website (legacy LISTS, line 3103).
const settingsLists: { list: Exclude<ListName, "activityTypes">; label: string; hasColour: boolean; hasDomain: boolean }[] = [
  { list: "brands", label: "Brands", hasColour: true, hasDomain: true },
  { list: "workTypes", label: "Work types", hasColour: true, hasDomain: false },
  { list: "requestTypes", label: "Request types (Pipeline dropdown)", hasColour: false, hasDomain: false },
  { list: "contentTypes", label: "Content types", hasColour: false, hasDomain: false },
  { list: "channels", label: "Channels", hasColour: false, hasDomain: false },
  { list: "salespeople", label: "Salespeople (Pipeline requests)", hasColour: false, hasDomain: false },
];

// The Lists tab of Settings (F44): Activity types first, as legacy puts them (line 4541), then the other lists and the
// legacy note. Admins edit every list; Operations edit activity types only (SPEC:592, brief decision 16).
export function SettingsListsTab({
  me,
  settings,
  onSave,
}: {
  me: Me;
  settings: Settings;
  onSave: (save: () => Promise<unknown>, message?: string) => void;
}) {
  const isAdmin = me.role === "admin";
  return (
    <>
      <ActivityTypesPanel userId={me.user.id} activityTypes={settings.activityTypes} canEdit={isAdmin || me.role === "ops"} onSave={onSave} />
      {settingsLists.map((settingsList) => (
        <SettingsListPanel
          key={settingsList.list}
          userId={me.user.id}
          list={settingsList.list}
          label={settingsList.label}
          hasColour={settingsList.hasColour}
          hasDomain={settingsList.hasDomain}
          values={settings[settingsList.list]}
          canEdit={isAdmin}
          onSave={onSave}
        />
      ))}
      <p className="muted settings-note">
        Hiding keeps the value on existing cards but removes it from new choices. Ids stay fixed so filters, reports and the Vector export keep working.
      </p>
    </>
  );
}
