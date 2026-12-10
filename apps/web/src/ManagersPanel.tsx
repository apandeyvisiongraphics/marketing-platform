import type { Member } from "@platform/shared";
import { updateMember } from "./api";
import { findInitials } from "./ReviewQueueCard";
import { roleLabels } from "./roleLabels";
import type { ToastMessage } from "./Toast";

// The "Managers" panel of Team & permissions (legacy lines 4593-4599): a tick per active member that sets the
// Manager flag, with their role and a "Manager" tag. Disabled for non-admins (legacy ro()).
// If the server refuses, its message is the toast and the tick goes back.
export function ManagersPanel({
  userId,
  members,
  isAdmin,
  onSaved,
  setToast,
}: {
  userId: number;
  members: Member[];
  isAdmin: boolean;
  onSaved: () => Promise<void>;
  setToast: (toast: ToastMessage) => void;
}) {
  // Saves the ticked or unticked Manager flag of one member, with the legacy toast.
  async function saveManager(member: Member, managerBox: HTMLInputElement) {
    const isManager = managerBox.checked;
    try {
      await updateMember(userId, member.id, { mgr: isManager });
      setToast({ message: isManager ? `${member.name} is now a manager: sees all work, no work of their own` : `${member.name} is no longer a manager` });
    } catch (error) {
      managerBox.checked = !isManager;
      setToast({ message: (error as Error).message });
    }
    await onSaved();
  }

  return (
    <section className="panel team-panel">
      <h3 className="panel-heading">
        Managers <small className="muted">see and manage everyone's work with no work of their own; left out of workload, team tabs and per-person counts</small>
      </h3>
      <div className="manager-list">
        {members
          .filter((member) => member.active)
          .map((member) => (
            <label key={member.id} className="manager-row">
              <input
                key={String(member.mgr)}
                type="checkbox"
                aria-label={`Manager: ${member.fullName}`}
                defaultChecked={member.mgr}
                disabled={!isAdmin}
                onChange={(event) => saveManager(member, event.target)}
              />
              <span className="avatar" style={{ background: member.color }} aria-hidden="true">
                {findInitials(member.name)}
              </span>
              <b className="manager-name">{member.fullName}</b>
              <span className="tag line">{roleLabels[member.role]}</span>
              {member.mgr && <span className="tag accent">Manager</span>}
            </label>
          ))}
      </div>
      <p className="muted team-note">A manager with the Admin role can do everything Amit can.</p>
    </section>
  );
}
