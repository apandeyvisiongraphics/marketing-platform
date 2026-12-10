import { useEffect, useRef, useState } from "react";
import type { DataExport, Me, TrashEntry } from "@platform/shared";
import { downloadCsvExport, downloadDataExport, fetchDataExport, fetchTrash, moveDemoRecordsToTrash, restoreTrashedRecord } from "./api";
import { DemoDataPanel } from "./DemoDataPanel";
import { TrashPanel } from "./TrashPanel";

// The CSV buttons in the legacy order. kpis.csv waits for KPIs in slice 9 (brief decision 11), so it has no button.
const csvCollections = ["items", "goals", "requests", "checkins"] as const;

// The Data & backups tab of Settings (F46, legacy setData, lines 3160-3166, and the DEMO panel, lines 4108-4120): the
// DEMO panel, Export with "Download everything (JSON)" and the CSVs, Trash and Database use. Legacy Backups is not built
// (brief decision 13). It reads the export once to count the collections and list DEMO records, and the trash; both are
// read again after a restore or after DEMO records move to the trash. Everyone may download; the server decides restores.
export function SettingsDataTab({ me, showToast }: { me: Me; showToast: (message: string) => void }) {
  const userId = me.user.id;
  const [dataExport, setDataExport] = useState<DataExport | null>(null);
  const [exportError, setExportError] = useState("");
  const [trash, setTrash] = useState<TrashEntry[] | null>(null);
  const [trashError, setTrashError] = useState("");
  const newestLoad = useRef(0);

  // Fetches the export and the trash and shows them, or their errors. Only the newest answers count.
  async function loadData() {
    const loadNumber = ++newestLoad.current;
    const [exportResult, trashResult] = await Promise.allSettled([fetchDataExport(userId), fetchTrash(userId)]);
    if (loadNumber !== newestLoad.current) return;
    if (exportResult.status === "fulfilled") setDataExport(exportResult.value);
    setExportError(exportResult.status === "rejected" ? (exportResult.reason as Error).message : "");
    if (trashResult.status === "fulfilled") setTrash(trashResult.value);
    setTrashError(trashResult.status === "rejected" ? (trashResult.reason as Error).message : "");
  }

  // Loads the export and the trash when the tab opens.
  useEffect(() => {
    loadData();
  }, []);

  // Saves a downloaded file through a temporary link, under the name the server gave, or shows why it failed.
  async function saveDownload(download: Promise<{ content: Blob; fileName: string | null }>, fallbackName: string) {
    try {
      const { content, fileName } = await download;
      const objectUrl = URL.createObjectURL(content);
      const saveLink = document.createElement("a");
      saveLink.href = objectUrl;
      saveLink.download = fileName ?? fallbackName;
      saveLink.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Takes a record out of the trash with the legacy toast "Restored <title>", or shows the server's refusal, then
  // loads the export and the trash again.
  async function restoreEntry(entry: TrashEntry) {
    try {
      await restoreTrashedRecord(userId, entry.type, entry.id);
      showToast(`Restored ${entry.title}`);
    } catch (error) {
      showToast((error as Error).message);
    }
    await loadData();
  }

  // Moves every DEMO record to the trash and says how many moved, or shows the server's refusal, then loads again.
  async function moveAllDemoRecords() {
    try {
      const result = await moveDemoRecordsToTrash(userId);
      showToast(`Moved ${result.trashed} DEMO record(s) to the trash`);
    } catch (error) {
      showToast((error as Error).message);
    }
    await loadData();
  }

  // Draws the counts of each collection of the export, "members: 7 · goals: 3 …" like legacy.
  function renderDatabaseUse() {
    if (exportError) {
      return (
        <p className="banner" role="alert">
          {exportError}
        </p>
      );
    }
    if (!dataExport) return <p className="muted">Loading…</p>;
    return (
      <p className="settings-note">
        {Object.entries(dataExport.collections)
          .map(([collection, records]) => `${collection}: ${records.length}`)
          .join(" · ")}
      </p>
    );
  }

  return (
    <>
      <DemoDataPanel
        collections={dataExport?.collections ?? null}
        loadError={exportError}
        isAdmin={me.role === "admin"}
        onMoveAll={moveAllDemoRecords}
      />
      <div className="two-columns">
        <div className="stack">
          <section className="panel" aria-label="Export">
            <h3 className="panel-heading">Export</h3>
            <p className="settings-note">
              One JSON file with every record, the settings and the data dictionary. This is the file to hand to GrokBot when
              Marketing Desk moves into Vector.
            </p>
            <div className="chips settings-add-row">
              <button type="button" className="btn primary" onClick={() => saveDownload(downloadDataExport(userId), "marketing-desk.json")}>
                Download everything (JSON)
              </button>
              {csvCollections.map((collection) => (
                <button
                  key={collection}
                  type="button"
                  className="btn sm"
                  onClick={() => saveDownload(downloadCsvExport(userId, collection), `${collection}.csv`)}
                >
                  {collection}.csv
                </button>
              ))}
            </div>
          </section>
        </div>
        <div className="stack">
          <TrashPanel me={me} entries={trash} loadError={trashError} members={dataExport?.collections.members ?? []} onRestore={restoreEntry} />
          <section className="panel" aria-label="Database use">
            <h3 className="panel-heading">Database use</h3>
            {renderDatabaseUse()}
          </section>
        </div>
      </div>
    </>
  );
}
