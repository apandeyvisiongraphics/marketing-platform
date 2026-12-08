import { useEffect } from "react";

// One toast message, with an Undo action when the change can be taken back.
// Each toast is a new object, so showing the same text again starts the wait again.
export type ToastMessage = { message: string; undo?: () => void } | null;

// The legacy toast at the bottom of the page. It hides 10 seconds after it shows when it offers Undo,
// otherwise 3.6 seconds, like the final legacy toast (legacy line 4962).
// setToast is the parent's state setter, which keeps the same identity, so other renders do not restart the wait.
export function Toast({ toast, setToast }: { toast: ToastMessage; setToast: (toast: ToastMessage) => void }) {
  // Starts the wait each time a toast shows, and stops it when the toast changes or the page closes.
  useEffect(() => {
    if (!toast) return;
    const hideTimer = setTimeout(() => setToast(null), toast.undo ? 10000 : 3600);
    return () => clearTimeout(hideTimer);
  }, [toast, setToast]);

  // Hides the toast and takes the change back, like the legacy Undo button.
  function runUndo() {
    setToast(null);
    toast?.undo?.();
  }

  return (
    <p className="toast" role="status">
      {toast && (
        <>
          <span>{toast.message}</span>
          {toast.undo && (
            <button type="button" onClick={runUndo}>
              Undo
            </button>
          )}
        </>
      )}
    </p>
  );
}
