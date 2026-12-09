import { useState, type HTMLAttributes, type ReactNode } from "react";
import type { KanbanColumn } from "./kanbanColumns";
import { useKanbanDrag } from "./useKanbanDrag";

// What the board tells a card it draws: whether it is the card being dragged, and the props of its ≡ handle.
export type CardDragState = { isDragged: boolean; handleProps: HTMLAttributes<HTMLSpanElement> };

// The Kanban board (legacy board override, lines 5050-5063): one column per value with its title and count, the cards
// with their ≡ handles and a drop line while dragging, the empty text ("Nothing here yet." unless given) in an empty
// column, and a "+ <label>" button in the columns canAddTo allows. Folded columns ("No owner" and the like) show only
// their head until clicked, per board and grouping, in memory only. renderColumnMenu adds a menu to an open column's head
// (the Goals quarter columns) and tail comes after the last column. It draws any card with an id through renderCard:
// work items, pipeline requests or goals.
export function KanbanBoard<Card extends { id: number }>({
  columns,
  boardKey,
  addLabel,
  emptyText = "Nothing here yet.",
  canAddTo,
  canMove,
  renderCard,
  renderColumnMenu,
  tail,
  onAdd,
  onDrop,
  onRefused,
}: {
  columns: (KanbanColumn & { items: Card[] })[];
  boardKey: string;
  addLabel: string;
  emptyText?: string;
  canAddTo: (columnKey: string) => boolean;
  canMove: (card: Card) => boolean;
  renderCard: (card: Card, dragState: CardDragState) => ReactNode;
  renderColumnMenu?: (column: KanbanColumn) => ReactNode;
  tail?: ReactNode;
  onAdd: (columnKey: string) => void;
  onDrop: (card: Card, fromKey: string, toKey: string, ids: number[]) => void;
  onRefused: () => void;
}) {
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const { dropTarget, buildHandleProps } = useKanbanDrag({ columns, canMove, onRefused, onDrop });

  // Draws one column, folded or open.
  function renderColumn(column: KanbanColumn & { items: Card[] }) {
    const foldKey = `${boardKey}|${column.key}`;
    const isFolded = column.folds && !unfolded.includes(foldKey);
    const isDropColumn = dropTarget?.columnKey === column.key;
    const draggedId = dropTarget?.itemId;
    const shownCards = column.items.filter((card) => card.id !== draggedId);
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
              {renderColumnMenu?.(column)}
            </div>
            <div className="kanban-body">
              {column.items.length === 0 && !isDropColumn && <p className="muted kanban-empty">{emptyText}</p>}
              {column.items.map((card) => (
                <div key={card.id} className="kanban-slot">
                  {isDropColumn && shownCards.indexOf(card) === dropTarget.place && <div className="drop-line" />}
                  {renderCard(card, { isDragged: card.id === draggedId, handleProps: buildHandleProps(card, column.key) })}
                </div>
              ))}
              {isDropColumn && dropTarget.place >= shownCards.length && <div className="drop-line" />}
            </div>
            {canAddTo(column.key) && (
              <button type="button" className="kanban-add" aria-label={`+ ${addLabel} in ${column.label}`} onClick={() => onAdd(column.key)}>
                + {addLabel}
              </button>
            )}
          </>
        )}
      </section>
    );
  }

  return (
    <div className="kanban-board">
      {columns.map(renderColumn)}
      {tail}
    </div>
  );
}
