import { useEffect, useState } from "react";
import type { Me, Member } from "@platform/shared";
import { fetchMembers } from "./api";
import { KeyUpdatesPanel } from "./KeyUpdatesPanel";
import { PageHeader } from "./PageHeader";
import { Toast, type ToastMessage } from "./Toast";

// The Home page (legacy VIEWR.home, line 2094). For now it shows the page header and the "Key updates this week" panel
// in the left column, where legacy puts it (decision 9); the other Home panels come with F22.
export function HomePage({ me }: { me: Me }) {
  const userId = me.user.id;
  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<ToastMessage>(null);

  // Loads the team once, for the names, avatars and the @ picker. A late answer for another user is ignored.
  useEffect(() => {
    let cancelled = false;
    fetchMembers(userId)
      .then((loadedMembers) => {
        if (!cancelled) setMembers(loadedMembers);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Shows a message in the toast.
  function showToast(message: string) {
    setToast({ message });
  }

  // The root is a div, so the panel is the only section holding its heading.
  return (
    <div>
      <PageHeader kicker="Workspace" title="Home" />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!members && !loadError && <p className="muted">Loading…</p>}
      {members && (
        <div className="two-columns">
          <div className="stack">
            <KeyUpdatesPanel me={me} members={members} showToast={showToast} />
          </div>
        </div>
      )}
      <Toast toast={toast} setToast={setToast} />
    </div>
  );
}
