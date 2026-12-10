// The short weekday names in legacy order, Sunday = 0 (legacy WD, line 1083).
const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Seven weekday checkboxes in a group named by `label` (legacy check-in days, line 3129). Ticking or unticking a day
// hands back the new days, sorted, as the server stores them.
export function WeekdayChoice({
  label,
  days,
  disabled,
  onChange,
}: {
  label: string;
  days: number[];
  disabled: boolean;
  onChange: (days: number[]) => void;
}) {
  // Adds or removes one day and keeps the days in order.
  function toggleDay(day: number, checked: boolean) {
    const otherDays = days.filter((chosenDay) => chosenDay !== day);
    onChange((checked ? [...otherDays, day] : otherDays).sort((first, second) => first - second));
  }

  return (
    <div className="chips" role="group" aria-label={label}>
      {weekdayNames.map((name, day) => (
        <label key={name} className="chip">
          <input type="checkbox" checked={days.includes(day)} disabled={disabled} onChange={(event) => toggleDay(day, event.target.checked)} /> {name}
        </label>
      ))}
    </div>
  );
}
