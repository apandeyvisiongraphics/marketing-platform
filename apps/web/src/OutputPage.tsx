import { useEffect, useState } from "react";
import type { Item, Me, Member, Output, OutputQuery, Settings } from "@platform/shared";
import { fetchItems, fetchMembers, fetchOutput, fetchSettings, updateItem } from "./api";
import { findIndiaDay } from "./dates";
import { OutputDrillDialog } from "./OutputDrillDialog";
import { buildOutputEvents, countEventsByBrand, findSelectedEvents, type OutputSelection } from "./outputEvents";
import { buildOutputColumns, buildOutputMatrix, describeSelectedColumn, describeSelectedType } from "./outputMatrix";
import { OutputMatrixTable } from "./OutputMatrixTable";
import { OutputPeopleTable } from "./OutputPeopleTable";
import { findOutputPeriod, moveOutputAnchor, type OutputPeriodKind } from "./outputPeriod";
import { OutputStats } from "./OutputStats";
import { OutputToolbar } from "./OutputToolbar";
import { PageHeader } from "./PageHeader";
import { Toast, type ToastMessage } from "./Toast";

// The legacy Output dashboard (F31, legacy VIEWR.output, lines 4409-4477): the stats, the toolbar, the People panel
// and the matrix by activity type, with a drill-down dialog behind each number. The counts come from GET /api/output;
// the drill-down entries, the stats the route has no totals for and the By brand matrix of one person come from the
// items with the same rules (decision 8). The period, grouping, person and "Show every activity type" stay on the page
// and are not saved as preferences. The top-bar brand is not applied (decision 9). It loads on open and on a change
// of period or grouping, and again after "Set activity type…".
export function OutputPage({ me }: { me: Me }) {
  const userId = me.user.id;
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [setupError, setSetupError] = useState("");
  const [loadedOutput, setLoadedOutput] = useState<{ queryKey: string; output: Output } | null>(null);
  const [outputError, setOutputError] = useState("");
  const [items, setItems] = useState<Item[] | null>(null);
  const [itemsError, setItemsError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const [periodKind, setPeriodKind] = useState<OutputPeriodKind>("month");
  const [anchor, setAnchor] = useState(findIndiaDay);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [by, setBy] = useState<OutputQuery["by"]>("person");
  const [personFilter, setPersonFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [selection, setSelection] = useState<OutputSelection | null>(null);
  const [toast, setToast] = useState<ToastMessage>(null);
  const period = findOutputPeriod(periodKind, anchor, customFrom, customTo);
  const queryKey = `${period.from}|${period.to}|${by}`;

  // Loads the team and the settings lists once, for names, brands and activity types. A late answer is ignored.
  useEffect(() => {
    let stopped = false;
    Promise.all([fetchMembers(userId), fetchSettings(userId)])
      .then(([loadedMembers, loadedSettings]) => {
        if (stopped) return;
        setMembers(loadedMembers);
        setSettings(loadedSettings);
      })
      .catch((error: Error) => {
        if (!stopped) setSetupError(error.message);
      });
    return () => {
      stopped = true;
    };
  }, [userId]);

  // Loads the counts of the period and grouping, and again after a change from the drill-down. An answer for an
  // earlier choice is ignored; a failed load shows its error until the next one works.
  useEffect(() => {
    let stopped = false;
    setOutputError("");
    fetchOutput(userId, { from: period.from, to: period.to, by })
      .then((output) => {
        if (!stopped) setLoadedOutput({ queryKey: `${period.from}|${period.to}|${by}`, output });
      })
      .catch((error: Error) => {
        if (!stopped) setOutputError(error.message);
      });
    return () => {
      stopped = true;
    };
  }, [userId, period.from, period.to, by, reloadCount]);

  // Loads the items behind the drill-down on open and again after a change from the drill-down.
  useEffect(() => {
    let stopped = false;
    fetchItems(userId)
      .then((loadedItems) => {
        if (stopped) return;
        setItems(loadedItems);
        setItemsError("");
      })
      .catch((error: Error) => {
        if (!stopped) setItemsError(error.message);
      });
    return () => {
      stopped = true;
    };
  }, [userId, reloadCount]);

  // Changes a toolbar choice and closes the drill-down, which belongs to the old choice (legacy S.outSel = null).
  function changeChoice(change: () => void) {
    change();
    setSelection(null);
  }

  // Opens the drill-down of a matrix number, limited to the chosen person when the columns are brands.
  function selectCell(typeId: string, columnKey: string) {
    setSelection({ typeId, columnKey, by, personFilter: by === "brand" ? personFilter : "" });
  }

  // Sets the activity type of untagged work from the drill-down, with the legacy toast "<title> · <type>", then
  // loads the counts and items again. A refusal shows the server's message.
  function setActivityType(item: Item, actType: string) {
    const typeName = settings!.activityTypes.find((activityType) => activityType.id === actType)?.name ?? actType;
    updateItem(userId, item.id, { actType })
      .then(() => {
        setToast({ message: `${item.title} · ${typeName}` });
        setReloadCount((count) => count + 1);
      })
      .catch((error: Error) => setToast({ message: error.message }));
  }

  const loadError = setupError || outputError || itemsError;
  const output = loadedOutput?.queryKey === queryKey ? loadedOutput.output : null;
  const isReady = members !== null && settings !== null && items !== null && output !== null;
  const events = items ? buildOutputEvents(items, period) : [];

  // Draws the stats once everything for the current choice is loaded (above the toolbar, as legacy).
  function renderStats(settings: Settings, output: Output) {
    return (
      <OutputStats
        activities={output.rows.reduce((sum, row) => sum + row.count, 0)}
        events={events}
        activityTypes={settings.activityTypes}
        onShowUntagged={() => setSelection({ typeId: "_none", columnKey: "*", by, personFilter: "" })}
      />
    );
  }

  // Draws the panels and the drill-down once everything for the current choice is loaded.
  function renderPanels(members: Member[], settings: Settings, output: Output) {
    const matrixRows =
      by === "brand" && personFilter ? countEventsByBrand(events.filter((event) => String(event.item.owner) === personFilter)) : output.rows;
    const personName = members.find((member) => String(member.id) === personFilter)?.name;
    const selectedCell =
      selection && selection.by === by && selection.personFilter === (by === "brand" ? personFilter : "") ? `${selection.typeId}\n${selection.columnKey}` : "";
    return (
      <>
        <OutputPeopleTable
          people={output.people}
          members={members}
          periodLabel={period.label}
          onShowPerson={(memberId) => setSelection({ typeId: "*", columnKey: String(memberId), by: "person", personFilter: "" })}
        />
        <OutputMatrixTable
          matrix={buildOutputMatrix(matrixRows, settings.activityTypes, showAll)}
          columns={buildOutputColumns(matrixRows, by, showAll, members, settings.brands)}
          grouping={by === "brand" ? `brand${personName ? ` · ${personName}` : ""}` : "person"}
          periodLabel={period.label}
          selectedCell={selectedCell}
          describeColumn={(columnKey) => describeSelectedColumn(columnKey, by, members, settings.brands)}
          onSelect={selectCell}
        />
        {selection && (
          <OutputDrillDialog
            heading={`${describeSelectedType(selection.typeId, settings.activityTypes)} · ${describeSelectedColumn(selection.columnKey, selection.by, members, settings.brands)}`}
            events={findSelectedEvents(events, selection, settings.activityTypes)}
            me={me}
            members={members}
            brands={settings.brands}
            activityTypes={settings.activityTypes}
            onSetActivityType={setActivityType}
            onClose={() => setSelection(null)}
          />
        )}
      </>
    );
  }

  return (
    <section>
      <PageHeader
        kicker="Measure"
        title="Output dashboard"
        subtitle="Work delivered, counted by person, activity type and brand. Only approved work counts, plus each routine ticked done. Results (traffic, leads, CPL, ROAS) stay on KPIs."
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {isReady && renderStats(settings, output)}
      {members && (
        <OutputToolbar
          periodKind={periodKind}
          period={period}
          by={by}
          personFilter={personFilter}
          showAll={showAll}
          members={members}
          onPeriodKindChange={(kind) => changeChoice(() => setPeriodKind(kind))}
          onMove={(step) => changeChoice(() => setAnchor(moveOutputAnchor(periodKind, anchor, step)))}
          onCustomFromChange={(day) => changeChoice(() => setCustomFrom(day))}
          onCustomToChange={(day) => changeChoice(() => setCustomTo(day))}
          onByChange={(choice) => changeChoice(() => setBy(choice))}
          onPersonFilterChange={(memberId) => changeChoice(() => setPersonFilter(memberId))}
          onShowAllChange={setShowAll}
        />
      )}
      {isReady ? renderPanels(members, settings, output) : !loadError && <p className="muted">Loading…</p>}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
