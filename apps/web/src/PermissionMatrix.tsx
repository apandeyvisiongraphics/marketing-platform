import { useEffect, useState } from "react";
import type { MatrixRole, Permission, Settings } from "@platform/shared";
import { fetchSettings, savePermission } from "./api";
import { roleLabels } from "./roleLabels";
import type { ToastMessage } from "./Toast";

// The rows of the editable matrix with their legacy labels, in the legacy order (legacy PERMS, line 3630).
const permissionRows: { permission: Permission; label: string }[] = [
  { permission: "approve", label: "Approve and close work, send it back, reopen or drop it" },
  { permission: "reassign", label: "Assign or reassign work (owner, helpers, request assignee)" },
  { permission: "dates", label: "Change a due date directly and approve date-change requests" },
  { permission: "editOthers", label: "Edit other people's projects, tasks and routines" },
  { permission: "goals", label: "Create and edit goals" },
  { permission: "pipeline", label: "Change pipeline requests (stage, details) and convert them to work" },
  { permission: "numbers", label: "Enter KPI, content target, website health and leads numbers" },
  { permission: "delete", label: "Archive or delete work" },
  { permission: "exec", label: "See the Executive dashboard" },
];

// The two columns an admin may tick; the Admin column is always ✓.
const matrixRoles: MatrixRole[] = ["ops", "member"];

// The "What each role can do" panel of Team & permissions (legacy lines 4093-4094): a tick per permission for
// Operations and Member, then the two fixed rows. Ticks are disabled for non-admins (legacy ro()).
// Each tick saves one cell with the toast "Permission saved"; if the server refuses, its message is the toast and
// the tick goes back.
export function PermissionMatrix({ userId, isAdmin, setToast }: { userId: number; isAdmin: boolean; setToast: (toast: ToastMessage) => void }) {
  const [perms, setPerms] = useState<Settings["perms"] | null>(null);
  const [loadError, setLoadError] = useState("");

  // Loads the matrix again from the settings, after the page opens and after every save.
  async function reloadPerms() {
    try {
      setPerms((await fetchSettings(userId)).perms);
      setLoadError("");
    } catch (error) {
      setLoadError((error as Error).message);
    }
  }

  // Loads the matrix when the page opens.
  useEffect(() => {
    fetchSettings(userId)
      .then((settings) => setPerms(settings.perms))
      .catch((error: Error) => setLoadError(error.message));
  }, [userId]);

  // Saves one ticked or unticked cell.
  async function saveCell(permission: Permission, role: MatrixRole, cellBox: HTMLInputElement) {
    const allowed = cellBox.checked;
    try {
      await savePermission(userId, permission, role, allowed);
      setToast({ message: "Permission saved" });
    } catch (error) {
      cellBox.checked = !allowed;
      setToast({ message: (error as Error).message });
    }
    await reloadPerms();
  }

  return (
    <section className="panel team-panel">
      <h3 className="panel-heading">
        What each role can do <small className="muted">checked every time someone saves, not just hidden buttons</small>
      </h3>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!perms && !loadError && <p className="muted">Loading permissions…</p>}
      {perms && (
        <table className="permission-table">
          <thead>
            <tr>
              <th>Permission</th>
              <th>Admin</th>
              <th>Operations</th>
              <th>Member</th>
            </tr>
          </thead>
          <tbody>
            {permissionRows.map(({ permission, label }) => (
              <tr key={permission}>
                <td>{label}</td>
                <td>✓</td>
                {matrixRoles.map((role) => (
                  <td key={role}>
                    <input
                      key={perms[permission][role]}
                      type="checkbox"
                      aria-label={`${label} for ${roleLabels[role]}`}
                      defaultChecked={perms[permission][role] === 1}
                      disabled={!isAdmin}
                      onChange={(event) => saveCell(permission, role, event.target)}
                    />
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <td>Change team, roles, lists, templates, check-in and reminder settings, KPI definitions</td>
              <td>✓</td>
              <td>—</td>
              <td>—</td>
            </tr>
            <tr>
              <td>
                Everyone: comment and @mention anywhere, check in on their own work, submit their own work for review, request a new due
                date, add pipeline requests
              </td>
              <td>✓</td>
              <td>✓</td>
              <td>✓</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
