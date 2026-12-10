import { useEffect, useRef, useState } from "react";
import type { Me, Settings } from "@platform/shared";
import { fetchSettings } from "./api";
import { CheckinSettingsPanel } from "./CheckinSettingsPanel";
import { PageHeader } from "./PageHeader";
import { SettingsDataTab } from "./SettingsDataTab";
import { ServerJobsPanel } from "./ServerJobsPanel";
import { SettingsListsTab } from "./SettingsListsTab";
import { SettingsQuartersTab } from "./SettingsQuartersTab";
import { SettingsRemindersTab } from "./SettingsRemindersTab";
import { SettingsTemplatesTab } from "./SettingsTemplatesTab";
import { Toast, type ToastMessage } from "./Toast";

// The Settings tabs in the legacy order and with the legacy texts (legacy TABS, line 3077). For Vector is Wave 3 and not built.
const settingsTabs = [
  { value: "lists", label: "Lists" },
  { value: "quarters", label: "Quarters" },
  { value: "templates", label: "Project templates" },
  { value: "checkin", label: "Check-in" },
  { value: "reminders", label: "Reminders" },
  { value: "data", label: "Data & backups" },
];

// The Settings page (F44, legacy VIEWR.setup, lines 3077-3083): the header with the help for admins or for everyone else,
// the tabs (Lists first) and the open tab. Every save shows its toast or the server's refusal, then the settings are
// fetched again; a saved panel starts again from the saved values.
export function SettingsPage({ me }: { me: Me }) {
  const isAdmin = me.role === "admin";
  const [tab, setTab] = useState("lists");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<ToastMessage>(null);
  const [refusedSaveCount, setRefusedSaveCount] = useState(0);
  const newestLoad = useRef(0);

  // Fetches the settings and shows them, or the error. Only the newest answer counts, so an older one never wins.
  async function loadSettings() {
    const loadNumber = ++newestLoad.current;
    try {
      const loaded = await fetchSettings(me.user.id);
      if (loadNumber !== newestLoad.current) return;
      setSettings(loaded);
      setLoadError("");
    } catch (error) {
      if (loadNumber === newestLoad.current) setLoadError((error as Error).message);
    }
  }

  // Loads the settings when the page opens.
  useEffect(() => {
    loadSettings();
  }, []);

  // Runs one save, then shows its toast (with Undo when given) or the server's refusal, and fetches the settings again.
  // A refusal also counts up refusedSaveCount, so the check-in, jobs and reminders panels redraw the stored values.
  async function runSave(save: () => Promise<unknown>, message?: string, undo?: () => void) {
    try {
      await save();
      if (message) setToast({ message, undo });
    } catch (error) {
      setToast({ message: (error as Error).message });
      setRefusedSaveCount((count) => count + 1);
    } finally {
      await loadSettings();
    }
  }

  // Draws the open tab once the settings are loaded.
  function renderTab(loaded: Settings) {
    if (tab === "lists") return <SettingsListsTab me={me} settings={loaded} onSave={runSave} />;
    if (tab === "quarters") return <SettingsQuartersTab me={me} quarters={loaded.quarters} onSave={runSave} />;
    if (tab === "templates") return <SettingsTemplatesTab me={me} settings={loaded} onSave={runSave} />;
    if (tab === "checkin") {
      return (
        <>
          <CheckinSettingsPanel
            key={`${refusedSaveCount} ${JSON.stringify(loaded.checkin)}`}
            userId={me.user.id}
            checkin={loaded.checkin}
            canEdit={isAdmin}
            onSave={runSave}
          />
          <ServerJobsPanel key={`${refusedSaveCount} ${JSON.stringify(loaded.jobs)}`} userId={me.user.id} jobs={loaded.jobs} canEdit={isAdmin} onSave={runSave} />
        </>
      );
    }
    if (tab === "reminders") {
      const escalationDays = loaded.reminders.escDays;
      return <SettingsRemindersTab key={`${refusedSaveCount} ${escalationDays}`} userId={me.user.id} escalationDays={escalationDays} canEdit={isAdmin} onSave={runSave} />;
    }
    return <SettingsDataTab me={me} showToast={(message) => setToast({ message })} />;
  }

  return (
    <section>
      <PageHeader
        kicker="Admin"
        title="Settings"
        subtitle={
          isAdmin
            ? "Changes here apply to everyone. Team members and permissions are on Team & permissions."
            : "Only Amit (admin) can change these settings. You can read them and export data."
        }
      />
      <div className="chips toolbar">
        <div className="segmented-control" role="group" aria-label="Settings tabs">
          {settingsTabs.map((settingsTab) => (
            <button key={settingsTab.value} type="button" aria-pressed={tab === settingsTab.value} onClick={() => setTab(settingsTab.value)}>
              {settingsTab.label}
            </button>
          ))}
        </div>
      </div>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!settings && !loadError && <p className="muted">Loading settings…</p>}
      {settings && renderTab(settings)}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
