import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

// Any card a board can move: a work item or a pipeline request.
type BoardCard = { id: number };

// A board column as the drag sees it: its key and its cards in board order.
type CardColumn<Card extends BoardCard> = { key: string; items: Card[] };

// Where a dragged card would land: its column and its place among the other cards there.
type DropTarget = { itemId: number; columnKey: string; place: number };

// A pointer that went down on a handle: the card, where it started, and whether the drag has begun.
type PointerStart<Card extends BoardCard> = {
  item: Card;
  fromKey: string;
  pointerId: number;
  startX: number;
  startY: number;
  isTouch: boolean;
  isDragging: boolean;
  holdTimer: ReturnType<typeof setTimeout> | null;
  target: DropTarget | null;
};

// How far a mouse or pen moves before a drag starts, how long a finger holds first, and how far it may move
// during that hold (legacy kMove and the pointerdown listener, lines 5114 and 5146).
const mouseStartPixels = 5;
const touchHoldMilliseconds = 170;
const touchSlackPixels = 10;

// How long a key move waits for its card to be drawn again before it stops putting the focus back.
const refocusMilliseconds = 3000;

// Lists the ids of a column's cards in board order.
function listIds(column: CardColumn<BoardCard>): number[] {
  return column.items.map((item) => item.id);
}

// Finds the column under a point and the place a drop there would give: the number of other cards whose middle is above it.
// A folded column takes the card at its end. Null when the point is over no column.
function findDropTarget(itemId: number, x: number, y: number): DropTarget | null {
  const columnElement = document
    .elementsFromPoint(x, y)
    .map((element) => element.closest<HTMLElement>("[data-column-key]"))
    .find((element) => element !== null);
  if (!columnElement) return null;
  if (columnElement.classList.contains("folded")) return { itemId, columnKey: columnElement.dataset.columnKey!, place: Number.MAX_SAFE_INTEGER };
  const cards = Array.from(columnElement.querySelectorAll<HTMLElement>("[data-card-id]")).filter((card) => Number(card.dataset.cardId) !== itemId);
  const place = cards.filter((card) => {
    const box = card.getBoundingClientRect();
    return y > box.top + box.height / 2;
  }).length;
  return { itemId, columnKey: columnElement.dataset.columnKey!, place };
}

// The ≡ handle's drag (legacy lines 5084-5170, pattern of SubtasksSection): pointer events with pointer capture, a mouse
// or pen starting after 5 px, a finger after a 170 ms hold (cancelled when it moves more than 10 px first), and the arrow
// keys: up and down reorder in the column, left and right move to the next column. onDrop gets the card, both columns and
// the target column's ids in their new order. canMove refuses a viewer; focus goes back to the handle after a key move.
// It moves any card with an id, so the item boards and the Pipeline board share it.
export function useKanbanDrag<Card extends BoardCard>({
  columns,
  canMove,
  onRefused,
  onDrop,
}: {
  columns: CardColumn<Card>[];
  canMove: (item: Card) => boolean;
  onRefused: () => void;
  onDrop: (item: Card, fromKey: string, toKey: string, ids: number[]) => void;
}) {
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const pointerStart = useRef<PointerStart<Card> | null>(null);
  const handleToRefocus = useRef<number | null>(null);

  // Puts the focus back on the moved card's handle once it is drawn again, possibly in another column, unless the
  // person already focused something else.
  useEffect(() => {
    if (handleToRefocus.current === null || (document.activeElement && document.activeElement !== document.body)) return;
    document.querySelector<HTMLElement>(`[data-handle-id="${handleToRefocus.current}"]`)?.focus();
  });

  // Starts following a pointer on a handle; a finger starts dragging after the hold.
  function startPointer(event: PointerEvent<HTMLSpanElement>, item: Card, fromKey: string) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!canMove(item)) return onRefused();
    event.currentTarget.setPointerCapture(event.pointerId);
    const isTouch = event.pointerType === "touch";
    const start: PointerStart<Card> = { item, fromKey, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, isTouch, isDragging: false, holdTimer: null, target: null };
    if (isTouch) start.holdTimer = setTimeout(() => beginDrag(start, start.startX, start.startY), touchHoldMilliseconds);
    pointerStart.current = start;
  }

  // Begins the drag and shows the drop line under the pointer.
  function beginDrag(start: PointerStart<Card>, x: number, y: number) {
    start.isDragging = true;
    placeDropLine(start, x, y);
  }

  // Moves the drop line to the column and place under the pointer.
  function placeDropLine(start: PointerStart<Card>, x: number, y: number) {
    start.target = findDropTarget(start.item.id, x, y);
    setDropTarget(start.target);
  }

  // Follows the pointer: starts the drag once it moved far enough, or cancels a finger that moved during its hold.
  function followPointer(event: PointerEvent<HTMLSpanElement>) {
    const start = pointerStart.current;
    if (!start || event.pointerId !== start.pointerId) return;
    if (start.isDragging) return placeDropLine(start, event.clientX, event.clientY);
    const distance = Math.abs(event.clientX - start.startX) + Math.abs(event.clientY - start.startY);
    if (start.isTouch && distance > touchSlackPixels) return stopPointer();
    if (!start.isTouch && distance >= mouseStartPixels) beginDrag(start, event.clientX, event.clientY);
  }

  // Forgets the pointer and hides the drop line.
  function stopPointer() {
    if (pointerStart.current?.holdTimer) clearTimeout(pointerStart.current.holdTimer);
    pointerStart.current = null;
    setDropTarget(null);
  }

  // Drops the card at the drop line: the target column's ids with the card at its place.
  function endPointer(event: PointerEvent<HTMLSpanElement>) {
    const start = pointerStart.current;
    if (!start || event.pointerId !== start.pointerId) return;
    stopPointer();
    const column = columns.find((candidate) => candidate.key === start.target?.columnKey);
    if (!start.isDragging || !start.target || !column) return;
    const ids = listIds(column).filter((id) => id !== start.item.id);
    ids.splice(Math.min(start.target.place, ids.length), 0, start.item.id);
    onDrop(start.item, start.fromKey, column.key, ids);
  }

  // Moves a card with the arrow keys on its handle: up and down inside its column, left and right to the next column's end.
  function moveWithArrowKeys(event: KeyboardEvent<HTMLSpanElement>, item: Card, fromKey: string) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    if (!canMove(item)) return onRefused();
    const columnIndex = columns.findIndex((column) => column.key === fromKey);
    rememberHandle(item.id);
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const ids = listIds(columns[columnIndex]);
      const place = ids.indexOf(item.id) + (event.key === "ArrowUp" ? -1 : 1);
      if (place < 0 || place >= ids.length) return;
      ids.splice(ids.indexOf(item.id), 1);
      ids.splice(place, 0, item.id);
      return onDrop(item, fromKey, fromKey, ids);
    }
    const target = columns[columnIndex + (event.key === "ArrowLeft" ? -1 : 1)];
    if (target) onDrop(item, fromKey, target.key, [...listIds(target), item.id]);
  }

  // Keeps a handle to refocus while its card's move is saved, for at most the refocus wait.
  function rememberHandle(itemId: number) {
    handleToRefocus.current = itemId;
    setTimeout(() => {
      if (handleToRefocus.current === itemId) handleToRefocus.current = null;
    }, refocusMilliseconds);
  }

  // Gives the props of a card's ≡ handle.
  function buildHandleProps(item: Card, fromKey: string) {
    return {
      onPointerDown: (event: PointerEvent<HTMLSpanElement>) => startPointer(event, item, fromKey),
      onPointerMove: followPointer,
      onPointerUp: endPointer,
      onPointerCancel: stopPointer,
      onKeyDown: (event: KeyboardEvent<HTMLSpanElement>) => moveWithArrowKeys(event, item, fromKey),
    };
  }

  return { dropTarget, buildHandleProps };
}
