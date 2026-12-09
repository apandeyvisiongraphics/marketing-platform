// The legacy view buttons of a page (legacy seg, line 1517; Work plan line 2668, Projects line 2721).
export function ViewSwitch({
  views,
  currentView,
  onChange,
}: {
  views: { value: string; label: string }[];
  currentView: string;
  onChange: (view: string) => void;
}) {
  return (
    <div className="segmented-control" role="group" aria-label="View">
      {views.map((view) => (
        <button
          key={view.value}
          type="button"
          aria-pressed={currentView === view.value}
          onClick={() => onChange(view.value)}
        >
          {view.label}
        </button>
      ))}
    </div>
  );
}
