import { useState } from "react";
import type { Health, Item, Me, Member } from "@platform/shared";
import { canEditItem } from "./ItemDrawer";
import { KanbanCard } from "./KanbanCard";
import type { BoardColumn } from "./kanbanColumns";
import { useKanbanDrag } from "./useKanbanDrag";

// The Kanban board (legacy board override, lines 5050-5063): one column per value with its title and count, the cards
// with their ≡ handles and a drop line while dragging, "Nothing here yet." in an empty column, and a "+ <kind>" button.
// Folded columns ("No owner" and the like) show only their head until clicked, per board and grouping, in memory only.
export function KanbanBoard({
  columns,
  groupBy,
  boardKey,
  me,
  members,
  allItems,
  addLabel,
  onOpenItem,
  onToggleDone,
  onAdd,
  onDrop,
  onRefused,
  onPostUpdate,
  showToast,
}: {
  columns: BoardColumn[];
  groupBy: string;
  boardKey: string;
  me: Me;
  members: Member[];
  allItems: Item[];
  addLabel: string;
  onOpenItem: (itemId: number) => void;
  onToggleDone: (item: Item) => void;
  onAdd: (columnKey: string) => void;
  onDrop: (item: Item, fromKey: string, toKey: string, ids: number[]) => void;
  onRefused: () => void;
  onPostUpdate: (item: Item, light: Health, note: string) => Promise<boolean>;
  showToast: (message: string) => void;
}) {
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const { dropTarget, buildHandleProps } = useKanbanDrag({ columns, canMove: (item) => canEditItem(item, me), onRefused, onDrop });

  // Lists the open items a card waits on (legacy depTag, line 3438).
  function findOpenWaitedOn(item: Item): Item[] {
    return allItems.filter((other) => item.dependsOn.includes(other.id) && !other.archived && other.status !== "done" && other.status !== "dropped");
  }

  // Draws one column, folded or open.
  function renderColumn(column: BoardColumn) {
    const foldKey = `${boardKey}|${column.key}`;
    const isFolded = column.folds && !unfolded.includes(foldKey);
    const isDropColumn = dropTarget?.columnKey === column.key;
    const draggedId = dropTarget?.itemId;
    const shownCards = column.items.filter((item) => item.id !== draggedId);
    return (
      <section key={column.key} className={`kanban-column${isFolded ? " folded" : ""}${isDropColumn ? " drop" : ""}`} aria-label={column.label} data-column-key={column.key}>
        {isFolded ? (
          <button
            type="button"
            className="kanban-head"
            title={`Show ${column.items.length} cards`}
            aria-label={`Show ${column.items.length} cards in ${column.label}`}
            onClick={() => setUnfolded([...unfolded, foldKey])}
          >
            <h3>{column.label}</h3>
            <span className="kanban-count">{column.items.length}</span>
          </button>
        ) : (
          <>
            <div className="kanban-head">
              <h3>{column.label}</h3>
              <span className="kanban-count">{column.items.length}</span>
            </div>
            <div className="kanban-body">
              {column.items.length === 0 && !isDropColumn && <p className="muted kanban-empty">Nothing here yet.</p>}
              {column.items.map((item) => (
                <div key={item.id} className="kanban-slot">
                  {isDropColumn && shownCards.indexOf(item) === dropTarget.place && <div className="drop-line" />}
                  <KanbanCard
                    item={item}
                    groupBy={groupBy}
                    members={members}
                    openWaitedOn={findOpenWaitedOn(item)}
                    canEdit={canEditItem(item, me)}
                    isDragged={item.id === draggedId}
                    handleProps={buildHandleProps(item, column.key)}
                    onOpen={() => onOpenItem(item.id)}
                    onToggleDone={() => onToggleDone(item)}
                    onPostUpdate={(light, note) => onPostUpdate(item, light, note)}
                    showToast={showToast}
                  />
                </div>
              ))}
              {isDropColumn && dropTarget.place >= shownCards.length && <div className="drop-line" />}
            </div>
            <button type="button" className="kanban-add" aria-label={`+ ${addLabel} in ${column.label}`} onClick={() => onAdd(column.key)}>
              + {addLabel}
            </button>
          </>
        )}
      </section>
    );
  }

  return <div className="kanban-board">{columns.map(renderColumn)}</div>;
}
