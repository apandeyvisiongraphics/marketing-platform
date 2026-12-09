// The legacy view buttons of a page (legacy seg, line 1517; Work plan line 2668, Projects line 2721).
// Views not in builtViews show disabled until a later update builds them.
export function ViewSwitch({
  views,
  builtViews,
  currentView,
  onChange,
}: {
  views: { value: string; label: string }[];
  builtViews: string[];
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
          disabled={!builtViews.includes(view.value)}
          title={builtViews.includes(view.value) ? undefined : "Coming in a later update"}
          onClick={() => onChange(view.value)}
        >
          {view.label}
        </button>
      ))}
    </div>
  );
}
