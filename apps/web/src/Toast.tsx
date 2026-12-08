import { useEffect } from "react";

// One toast message. Each toast is a new object, so showing the same text again starts the wait again.
export type ToastMessage = { message: string } | null;

// The legacy toast at the bottom of the page. It hides 3.6 seconds after it shows,
// like the final legacy toast without Undo (legacy line 4966).
// setToast is the parent's state setter, which keeps the same identity, so other renders do not restart the wait.
export function Toast({ toast, setToast }: { toast: ToastMessage; setToast: (toast: ToastMessage) => void }) {
  // Starts the wait each time a toast shows, and stops it when the toast changes or the page closes.
  useEffect(() => {
    if (!toast) return;
    const hideTimer = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(hideTimer);
  }, [toast, setToast]);

  return (
    <p className="toast" role="status">
      {toast?.message}
    </p>
  );
}
