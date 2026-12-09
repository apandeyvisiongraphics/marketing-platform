// The legacy bar over the List when rows are ticked (legacy listView, line 2612): the count, "Bulk edit…",
// "Mark done" for people with `approve`, and "Clear selection".
export function BulkSelectionBar({
  selectedCount,
  canApprove,
  onBulkEdit,
  onMarkDone,
  markingDone,
  onClear,
}: {
  selectedCount: number;
  canApprove: boolean;
  onBulkEdit: () => void;
  onMarkDone: () => void;
  markingDone: boolean;
  onClear: () => void;
}) {
  return (
    <div className="bulkbar" role="toolbar" aria-label="Selected items">
      <b>{selectedCount} selected</b>
      <button type="button" className="btn sm" onClick={onBulkEdit}>
        Bulk edit…
      </button>
      {canApprove && (
        <button type="button" className="btn sm" onClick={onMarkDone} disabled={markingDone}>
          Mark done
        </button>
      )}
      <span className="bulkbar-gap" />
      <button type="button" className="btn sm" onClick={onClear}>
        Clear selection
      </button>
    </div>
  );
}
