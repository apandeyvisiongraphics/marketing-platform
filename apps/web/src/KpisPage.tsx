import { useEffect, useRef, useState } from "react";
import type { Kpi, ListValue, Me, Member, Prefs } from "@platform/shared";
import { fetchKpis, fetchKpiValues, fetchMembers, fetchSettings, saveKpiValue } from "./api";
import { addMonths, findIndiaDay, formatPeriod } from "./dates";
import { KpiFormModal } from "./KpiFormModal";
import { KpiHeadlineTile } from "./KpiHeadlineTile";
import { KpiMonthTable } from "./KpiMonthTable";
import { buildValueLookup, findLastQuarters, findQuarterMonths, findShownGroups, findValueKey, type KpiValueLookup } from "./kpiNumbers";
import { KpiQuarterTable } from "./KpiQuarterTable";
import { ManageKpisModal } from "./ManageKpisModal";
import { PageHeader } from "./PageHeader";
import { Toast, type ToastMessage } from "./Toast";
import { readTextPref } from "./usePrefs";

// The Monthly / Quarterly buttons (pref `kper`) and the level buttons (pref `klevel`), as in legacy (line 3000).
const periodChoices = [
  { value: "month", label: "Monthly" },
  { value: "quarter", label: "Quarterly" },
];
const levelChoices = [
  { value: "all", label: "All levels" },
  { value: "company", label: "Company" },
  { value: "brand", label: "Brand" },
  { value: "employee", label: "Employee" },
];

// The dialog open over the page: "Manage KPIs", or the KPI form for a new KPI (null) or one KPI.
type KpiDialog = { kind: "manage" } | { kind: "form"; kpi: Kpi | null } | null;

// The legacy KPIs page (F34, legacy VIEWR.kpis, lines 2996-3035, and the Quarterly view, lines 3940-3963): the header
// with "Manage KPIs" (admin) and "Enter values" / "Done entering" (`numbers`); the Monthly / Quarterly and level
// buttons, the month arrows and "This month"; then the headline tiles and one table per group, or the Quarterly
// tables. Archived KPIs are not shown. The values come from GET /api/kpi-values for the twelve months the views need,
// loaded on open and whenever the month changes; the top-bar brand does not filter this page (brief decision 9).
export function KpisPage({ me, prefs, setPref }: { me: Me; prefs: Prefs["prefs"]; setPref: (key: string, value: unknown) => void }) {
  const userId = me.user.id;
  const isAdmin = me.role === "admin";
  const period = readTextPref(prefs, "kper", "month") === "quarter" ? "quarter" : "month";
  const savedLevel = readTextPref(prefs, "klevel", "all");
  const level = levelChoices.some((choice) => choice.value === savedLevel) ? savedLevel : "all";
  const [shownMonth, setShownMonth] = useState(() => findIndiaDay().slice(0, 7));
  const [isEntering, setIsEntering] = useState(false);
  const [kpis, setKpis] = useState<Kpi[] | null>(null);
  const [values, setValues] = useState<KpiValueLookup | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [brands, setBrands] = useState<ListValue[] | null>(null);
  const [kpisError, setKpisError] = useState("");
  const [valuesError, setValuesError] = useState("");
  const [teamError, setTeamError] = useState("");
  const [dialog, setDialog] = useState<KpiDialog>(null);
  const [toast, setToast] = useState<ToastMessage>(null);
  const newestValuesLoad = useRef(0);
  const quarters = findLastQuarters(shownMonth);

  // Loads the team and the brands once, for the level lines and the KPI form.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchMembers(userId), fetchSettings(userId)])
      .then(([loadedMembers, settings]) => {
        if (cancelled) return;
        setMembers(loadedMembers);
        setBrands(settings.brands);
      })
      .catch((error: Error) => {
        if (!cancelled) setTeamError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Loads the KPIs when the page opens.
  useEffect(() => {
    reloadKpis();
  }, [userId]);

  // Loads the values whenever the shown month changes, showing "Loading…" rather than another month's values.
  useEffect(() => {
    setValues(null);
    reloadValues();
  }, [userId, shownMonth]);

  // Fetches the KPIs, again after a KPI is saved, and clears or shows the error.
  function reloadKpis() {
    fetchKpis(userId)
      .then((loadedKpis) => {
        setKpis(loadedKpis);
        setKpisError("");
      })
      .catch((error: Error) => setKpisError(error.message));
  }

  // Fetches the values from the first month of the oldest quarter shown to the last month of the shown quarter, which
  // holds the six months of the Monthly view too. Only the newest load is used, so a slow answer for another month
  // never replaces the shown one.
  function reloadValues() {
    const thisLoad = ++newestValuesLoad.current;
    fetchKpiValues(userId, findQuarterMonths(quarters[0])[0], findQuarterMonths(quarters[3])[2])
      .then((loadedValues) => {
        if (thisLoad !== newestValuesLoad.current) return;
        setValues(buildValueLookup(loadedValues));
        setValuesError("");
      })
      .catch((error: Error) => {
        if (thisLoad === newestValuesLoad.current) setValuesError(error.message);
      });
  }

  // Moves the shown month by some months (legacy ACT.knav).
  function moveMonth(months: number) {
    setShownMonth((current) => addMonths(current, months));
  }

  // Saves the shown month's value of a KPI (legacy CHG.kval) with the legacy toast "Saved <name> for <Mon YY>", or shows
  // the server's refusal. Tells the table whether it was saved.
  async function saveValue(kpi: Kpi, value: number | null): Promise<boolean> {
    const month = shownMonth;
    try {
      const saved = await saveKpiValue(userId, kpi.id, month, value);
      setValues((current) => current && new Map(current).set(findValueKey(kpi.id, month), saved.v));
      setToast({ message: `Saved ${kpi.name} for ${formatPeriod("monthly", month, true)}` });
      return true;
    } catch (error) {
      setToast({ message: (error as Error).message });
      return false;
    }
  }

  // Closes the KPI form after a save with the legacy toast "KPI saved", and loads the KPIs and values again (an
  // automatic KPI's values come from the server).
  function finishKpiSave() {
    setDialog(null);
    setToast({ message: "KPI saved" });
    reloadKpis();
    reloadValues();
  }

  // Shows a message in the toast.
  function showToast(message: string) {
    setToast({ message });
  }

  // Draws a row of buttons where one is chosen (legacy seg), saving the choice in a preference.
  function renderChoices(label: string, choices: { value: string; label: string }[], current: string, prefKey: string) {
    return (
      <div className="segmented-control" role="group" aria-label={label}>
        {choices.map((choice) => (
          <button key={choice.value} type="button" aria-pressed={current === choice.value} onClick={() => setPref(prefKey, choice.value)}>
            {choice.label}
          </button>
        ))}
      </div>
    );
  }

  // Draws the Monthly view: the empty state, the headline tiles and one table per group.
  function renderMonthly(shownKpis: Kpi[], lookup: KpiValueLookup) {
    const previousMonth = addMonths(shownMonth, -1);
    const months = [5, 4, 3, 2, 1, 0].map((monthsBack) => addMonths(shownMonth, -monthsBack));
    const headlineKpis = shownKpis.filter((kpi) => kpi.headline);
    return (
      <>
        {shownKpis.length === 0 && (
          <div className="empty-state">
            <h3>No KPIs defined yet</h3>
            <p>{isAdmin ? "Add KPIs with Manage KPIs." : "Ask Amit to set up the KPI list."}</p>
          </div>
        )}
        {headlineKpis.length > 0 && (
          <div className="kpi-tiles">
            {headlineKpis.map((kpi) => (
              <KpiHeadlineTile
                key={kpi.id}
                kpi={kpi}
                value={lookup.get(findValueKey(kpi.id, shownMonth)) ?? null}
                previousValue={lookup.get(findValueKey(kpi.id, previousMonth)) ?? null}
                previousMonth={previousMonth}
                onOpen={isAdmin ? () => setDialog({ kind: "form", kpi }) : null}
              />
            ))}
          </div>
        )}
        {findShownGroups(shownKpis).map((group) => (
          <KpiMonthTable
            key={group}
            group={group}
            kpis={shownKpis.filter((kpi) => kpi.group === group)}
            months={months}
            shownMonth={shownMonth}
            values={lookup}
            brands={brands!}
            members={members!}
            isEntering={isEntering}
            isAdmin={isAdmin}
            onOpenKpi={(kpi) => setDialog({ kind: "form", kpi })}
            onSaveValue={saveValue}
          />
        ))}
      </>
    );
  }

  // Draws the Quarterly view: the legacy note and one table per group.
  function renderQuarterly(shownKpis: Kpi[], lookup: KpiValueLookup) {
    return (
      <>
        <p className="muted kpi-note">
          Quarterly view: counts and spend add up the three months; rates, costs per lead or click, scores and percentages are the average of the
          months entered. Quarter target = monthly target × 3 for counts and spend.
        </p>
        {findShownGroups(shownKpis).map((group) => (
          <KpiQuarterTable key={group} group={group} kpis={shownKpis.filter((kpi) => kpi.group === group)} quarters={quarters} values={lookup} />
        ))}
      </>
    );
  }

  const loadError = kpisError || valuesError || teamError;
  const isReady = kpis !== null && values !== null && members !== null && brands !== null;
  const shownKpis = kpis ? kpis.filter((kpi) => !kpi.archived && (level === "all" || kpi.level === level)) : [];
  const longMonth = formatPeriod("monthly", shownMonth);
  const headerActions = (
    <>
      {isAdmin && (
        <button type="button" className="btn" onClick={() => setDialog({ kind: "manage" })}>
          Manage KPIs
        </button>
      )}
      {me.can.numbers && (
        <button type="button" className={isEntering ? "btn dark" : "btn primary"} onClick={() => setIsEntering(!isEntering)}>
          {isEntering ? "Done entering" : "Enter values"}
        </button>
      )}
    </>
  );
  return (
    <section>
      <PageHeader
        kicker="Monthly marketing scorecard"
        title="KPIs"
        subtitle="Enter each month's numbers from Google Ads, GA4, Search Console, Semrush and Google Business Profile. Team delivery numbers fill in from Marketing Desk. Vector will feed these automatically later."
        actions={headerActions}
      />
      <div className="chips toolbar">
        {renderChoices("Period", periodChoices, period, "kper")}
        {renderChoices("Level", levelChoices, level, "klevel")}
        <button type="button" className="btn sm" aria-label="Previous month" onClick={() => moveMonth(-1)}>
          ◀
        </button>
        <b className="kpi-month">{longMonth}</b>
        <button type="button" className="btn sm" aria-label="Next month" onClick={() => moveMonth(1)}>
          ▶
        </button>
        <button type="button" className="btn sm" onClick={() => setShownMonth(findIndiaDay().slice(0, 7))}>
          This month
        </button>
        {isEntering && <span className="tag warn">Entering values for {longMonth}. Changes save as you type.</span>}
      </div>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!isReady && !loadError && <p className="muted">Loading…</p>}
      {isReady && (period === "quarter" ? renderQuarterly(shownKpis, values) : renderMonthly(shownKpis, values))}
      {isReady && dialog?.kind === "manage" && (
        <ManageKpisModal kpis={kpis} onEdit={(kpi) => setDialog({ kind: "form", kpi })} onAdd={() => setDialog({ kind: "form", kpi: null })} onClose={() => setDialog(null)} />
      )}
      {isReady && dialog?.kind === "form" && (
        <KpiFormModal
          userId={userId}
          kpi={dialog.kpi}
          brands={brands}
          members={members}
          onSaved={finishKpiSave}
          onClose={() => setDialog(null)}
          showToast={showToast}
        />
      )}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
