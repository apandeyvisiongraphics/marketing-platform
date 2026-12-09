// The Timeline legend (legacy line 2803): the bar, the milestone states and the due date.
export function TimelineLegend() {
  return (
    <div className="legend">
      <span>
        <i className="legend-bar" />
        Start to due · fill = % of milestones done
      </span>
      <span>
        <i className="legend-milestone" />
        Milestone
      </span>
      <span>
        <i className="legend-milestone done" />
        Milestone done
      </span>
      <span>
        <i className="legend-milestone past" />
        Date passed, not done
      </span>
      <span>
        <i className="legend-due" />
        Due date
      </span>
    </div>
  );
}
