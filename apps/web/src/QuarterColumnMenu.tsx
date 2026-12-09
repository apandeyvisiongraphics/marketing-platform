import { useState } from "react";
import type { QuarterSetting } from "@platform/shared";
import type { QuarterAction } from "./quarterActions";

// The ⋯ menu of a quarter column on the Goals board (legacy onMenu, line 2597): "Hide column" or "Show column",
// "Archive quarter (finished)" or "Restore column", then "Move left" and "Move right". Choosing one closes the menu.
export function QuarterColumnMenu({ quarter, onChoose }: { quarter: QuarterSetting; onChoose: (action: QuarterAction) => void }) {
  const [menuOpen, setMenuOpen] = useState(false);

  // Closes the menu and runs the chosen action.
  function choose(action: QuarterAction) {
    setMenuOpen(false);
    onChoose(action);
  }

  return (
    <div className="menu-anchor kanban-menu">
      <button
        type="button"
        className="icon-button"
        aria-label={`Column menu for ${quarter.id}`}
        title="Column menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(!menuOpen)}
      >
        ⋯
      </button>
      {menuOpen && (
        <div className="menu" role="menu">
          <button type="button" role="menuitem" onClick={() => choose("hide")}>
            {quarter.hidden ? "Show column" : "Hide column"}
          </button>
          <button type="button" role="menuitem" onClick={() => choose("archive")}>
            {quarter.archived ? "Restore column" : "Archive quarter (finished)"}
          </button>
          <hr />
          <button type="button" role="menuitem" onClick={() => choose("left")}>
            Move left
          </button>
          <button type="button" role="menuitem" onClick={() => choose("right")}>
            Move right
          </button>
        </div>
      )}
    </div>
  );
}
