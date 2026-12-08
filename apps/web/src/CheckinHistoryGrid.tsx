import { Fragment, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { Checkin, Health, Item, Me, Member, Settings } from "@platform/shared";
import { compareCheckinItems, dayStatusLabels, findDayLight, findTodayStatus, shortenTitle, type DayStatus } from "./checkinStatus";
import { CheckinTodayPopup, isLightPressed, todayLights } from "./CheckinTodayPopup";
import { findIndiaDay, findWorkDays, formatDay, formatShortWeekday, isWorkDay } from "./dates";
import { canEditItem } from "./ItemDrawer";

// The "Status today" filter buttons and the colour group each keeps (legacy CKF strip, line 2435).
const statusFilters = [
  { value: "", label: "All" },
  { value: "red", label: "Red" },
  { value: "yellow", label: "Yellow" },
  { value: "green", label: "Green" },
  { value: "none", label: "No check-in" },
];

// The grid's legend, in the legacy order (line 2534).
const legend: [string, string][] = [
  ["on", "On track"],
  ["risk", "At risk"],
  ["blocked", "Blocked or late"],
  ["miss", "No check-in"],
  ["due", "Due today"],
  ["na", "Before tracking started"],
];

// Gives the colour group of today's state for the "Status today" filter (legacy CKF norm, line 2431).
function findStatusColour(status: DayStatus): string {
  if (status === "on") return "green";
  if (status === "risk") return "yellow";
  if (status === "blocked" || status === "late") return "red";
  return "none";
}

// Reads a choice kept on this device, or the fallback when none is kept or storage is off.
function readStoredChoice(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

// Keeps a choice on this device; nothing happens when storage is off.
function storeChoice(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

// The open pop-up: the item, the cell or button it opens under, and the light a phone button picked first.
type OpenPopup = { item: Item; opener: HTMLElement; startLight: Health | null };

// The "Daily status history" grid of the check-in page (legacy line 2532 and the Traction grid, line 5321): the last
// 10, 20 or 30 work days per open project or task, with the Show and Status today filters (kept on this device),
// "Same as yesterday", the legend and today's cell pop-up. At 700px and narrower the grid gives way to one card per
// owner with Green, Yellow and Red for each item.
export function CheckinHistoryGrid({
  me,
  items,
  checkins,
  members,
  checkinSettings,
  sameAsYesterdayCount,
  onSaveTodayLight,
  onCopyYesterday,
  showToast,
}: {
  me: Me;
  items: Item[];
  checkins: Checkin[];
  members: Member[];
  checkinSettings: Settings["checkin"];
  sameAsYesterdayCount: number;
  onSaveTodayLight: (item: Item, health: Health, reason: string) => Promise<void>;
  onCopyYesterday: () => Promise<void>;
  showToast: (message: string) => void;
}) {
  const [dayCount, setDayCount] = useState(() => {
    const stored = Number(readStoredChoice("checkin-days", "30"));
    return [10, 20, 30].includes(stored) ? stored : 30;
  });
  const [shownName, setShownName] = useState(() => readStoredChoice("checkin-show", ""));
  const [statusFilter, setStatusFilter] = useState(() => readStoredChoice("checkin-status", ""));
  const [copying, setCopying] = useState(false);
  const [openPopup, setOpenPopup] = useState<OpenPopup | null>(null);
  const today = findIndiaDay();
  const days = findWorkDays(dayCount, checkinSettings.days);

  // Finds the owner's name, or "No owner".
  function findOwnerName(item: Item): string {
    return members.find((member) => member.id === item.owner)?.name ?? "No owner";
  }

  // Shows 10, 20 or 30 work days and keeps the choice.
  function chooseDayCount(count: number) {
    setDayCount(count);
    storeChoice("checkin-days", String(count));
  }

  // Shows one person's items, or everyone's, and keeps the choice.
  function chooseShownName(name: string) {
    setShownName(name);
    storeChoice("checkin-show", name);
  }

  // Filters by today's colour, and keeps the choice.
  function chooseStatusFilter(value: string) {
    setStatusFilter(value);
    storeChoice("checkin-status", value);
  }

  // Runs "Same as yesterday" once at a time.
  async function copyYesterday() {
    setCopying(true);
    await onCopyYesterday();
    setCopying(false);
  }

  // Opens the pop-up under the clicked cell or phone button.
  function openPopupFor(item: Item, element: HTMLElement, startLight: Health | null) {
    setOpenPopup({ item, opener: element, startLight });
  }

  // Closes the pop-up and gives focus back to the cell or phone button that opened it.
  function closePopup() {
    openPopup?.opener.focus();
    setOpenPopup(null);
  }

  // Opens today's cell pop-up with Enter or Space, as a button does.
  function openPopupByKey(event: KeyboardEvent<HTMLSpanElement>, item: Item) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openPopupFor(item, event.currentTarget, null);
  }

  // A phone card button: Green saves at once (nothing to send when today is already On track),
  // Yellow and Red open the pop-up with that light picked.
  function pickPhoneLight(event: MouseEvent<HTMLButtonElement>, item: Item, health: Health) {
    if (health === "on") {
      if (findTodayStatus(item, checkinSettings) !== "on") onSaveTodayLight(item, "on", "");
    } else openPopupFor(item, event.currentTarget, health);
  }

  // Gives the day the item was made in India, so earlier days show "Before tracking started".
  function findCreatedDay(item: Item): string {
    return findIndiaDay(new Date(item.createdAt));
  }

  const ownerNames = [...new Set(items.map(findOwnerName))].sort();
  const activeShownName = ownerNames.includes(shownName) ? shownName : "";
  const rows = [...items]
    .sort((first, second) => findOwnerName(first).localeCompare(findOwnerName(second)) || compareCheckinItems(first, second))
    .filter((item) => !activeShownName || findOwnerName(item) === activeShownName)
    .filter((item) => !statusFilter || findStatusColour(findTodayStatus(item, checkinSettings)) === statusFilter);
  const owners = [...new Set(rows.map(findOwnerName))];

  // Draws one day cell: today's state, a past day's light, before the item was made, or no check-in.
  // Today's cell of an item I may check in is a button that opens the pop-up.
  function renderCell(item: Item, day: string) {
    const status: DayStatus = day === today ? findTodayStatus(item, checkinSettings) : (findDayLight(item, day, checkins) ?? (day < findCreatedDay(item) ? "na" : "miss"));
    const title = `${formatDay(day)}: ${status === "na" ? "Before tracking started" : dayStatusLabels[status]}`;
    if (day !== today || status === "na" || !canEditItem(item, me)) {
      return <span key={day} className={`checkin-cell c-${status}`} title={title} role="img" aria-label={title} />;
    }
    const descriptionId = `checkin-today-${item.id}`;
    return (
      <Fragment key={day}>
        <span
          className={`checkin-cell c-${status} settable`}
          title={title}
          role="button"
          tabIndex={0}
          aria-label={`${item.title}. Click to set.`}
          aria-describedby={descriptionId}
          onClick={(event) => openPopupFor(item, event.currentTarget, null)}
          onKeyDown={(event) => openPopupByKey(event, item)}
        />
        <span id={descriptionId} hidden>
          {title}
        </span>
      </Fragment>
    );
  }

  return (
    <section className="panel" aria-label="Daily status history">
      <h3 className="panel-heading checkin-grid-heading">
        <span>
          Daily status history <small>last {days.length} work days</small>
        </span>
        <span className="checkin-filter-buttons" role="group" aria-label="Days shown">
          {[10, 20, 30].map((count) => (
            <button key={count} type="button" aria-pressed={count === dayCount} onClick={() => chooseDayCount(count)}>
              {count} days
            </button>
          ))}
        </span>
      </h3>
      <div className="checkin-filters">
        {ownerNames.length > 1 && (
          <label className="checkin-filter-label">
            Show
            <select value={activeShownName} onChange={(event) => chooseShownName(event.target.value)}>
              <option value="">Everyone</option>
              {ownerNames.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        )}
        <span className="checkin-filter-buttons" role="group" aria-label="Status today">
          {statusFilters.map(({ value, label }) => (
            <button key={label} type="button" className={value && `filter-${value}`} aria-pressed={statusFilter === value} onClick={() => chooseStatusFilter(value)}>
              {label}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="checkin-same"
          disabled={copying || sameAsYesterdayCount === 0}
          title="Copy yesterday’s status and comment to each of your items not checked in today"
          onClick={copyYesterday}
        >
          Same as yesterday · {sameAsYesterdayCount}
        </button>
      </div>
      <div className="checkin-legend">
        {legend.map(([status, label]) => (
          <span key={status}>
            <span className={`checkin-cell c-${status}`} />
            {label}
          </span>
        ))}
      </div>
      <div className="checkin-grid-frame">
        <div className="checkin-grid" style={{ gridTemplateColumns: `minmax(330px, 1fr) repeat(${days.length}, 16px) 96px` }}>
          <span className="checkin-day-head checkin-name-head">Project or task · owner</span>
          {days.map((day) => (
            <span key={day} className={`checkin-day-head${day === today ? " today" : ""}`}>
              {formatShortWeekday(day)}
              <br />
              {Number(day.slice(8))}
            </span>
          ))}
          <span className="checkin-day-head checkin-now-head">Today</span>
          {rows.map((item) => {
            const status = findTodayStatus(item, checkinSettings);
            return (
              <div key={item.id} className="checkin-grid-row">
                <a className="checkin-grid-name" href={`#item-${item.id}`} title={item.title}>
                  <span>{shortenTitle(item.title)}</span>
                  <small> · {findOwnerName(item)}</small>
                </a>
                {days.map((day) => renderCell(item, day))}
                <span className={`checkin-now now-${status}`}>{status === "na" ? "" : dayStatusLabels[status]}</span>
              </div>
            );
          })}
        </div>
      </div>
      {rows.length === 0 && <p className="muted">No open projects or tasks yet.</p>}
      {isWorkDay(today, checkinSettings.days) && (
        <div className="checkin-phone-cards">
          {owners.map((owner) => (
            <div key={owner} className="checkin-phone-card">
              <h4>{owner}</h4>
              {rows
                .filter((item) => findOwnerName(item) === owner)
                .map((item) => {
                  const status = findTodayStatus(item, checkinSettings);
                  return (
                    <div key={item.id} className="checkin-phone-row">
                      <a href={`#item-${item.id}`}>{item.title}</a>
                      {canEditItem(item, me) ? (
                        <div className="checkin-gyr" role="group" aria-label={`Today for ${item.title}`}>
                          {todayLights.map(({ health, label }) => (
                            <button
                              key={health}
                              type="button"
                              data-health={health}
                              aria-pressed={isLightPressed(health, status)}
                              onClick={(event) => pickPhoneLight(event, item, health)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="muted">Only the owner can check in.</p>
                      )}
                    </div>
                  );
                })}
            </div>
          ))}
        </div>
      )}
      {openPopup && (
        <CheckinTodayPopup
          item={openPopup.item}
          anchor={openPopup.opener.getBoundingClientRect()}
          status={findTodayStatus(openPopup.item, checkinSettings)}
          startLight={openPopup.startLight}
          onSave={(health, reason) => onSaveTodayLight(openPopup.item, health, reason)}
          onClose={closePopup}
          showToast={showToast}
        />
      )}
    </section>
  );
}
