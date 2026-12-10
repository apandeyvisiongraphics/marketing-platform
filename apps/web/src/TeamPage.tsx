import { useEffect, useState } from "react";
import { RoleSchema, type Member, type MemberUpdate } from "@platform/shared";
import { AddMemberRow } from "./AddMemberRow";
import { fetchAllMembers, updateMember } from "./api";
import { ManagersPanel } from "./ManagersPanel";
import { PageHeader } from "./PageHeader";
import { PermissionMatrix } from "./PermissionMatrix";
import { findInitials } from "./ReviewQueueCard";
import { roleLabels } from "./roleLabels";
import { Toast, type ToastMessage } from "./Toast";

// The Team & permissions page (F21, legacy lines 3086-3101 and 4089-4104): every member, removed ones included,
// with first name, full name, role, colour and email to change, ↑ / ↓ to reorder, and a button to remove them from
// the team or bring them back. The signed-in admin's own row has no remove button.
// Everyone may open it; for non-admins every field and ↑ / ↓ are disabled, and Remove from team, Reactivate and the
// add row are not drawn (legacy ro()). The server refuses their writes anyway.
export function TeamPage({ userId, ownMemberId, isAdmin }: { userId: number; ownMemberId: number; isAdmin: boolean }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<ToastMessage>(null);
  const [emailErrors, setEmailErrors] = useState<Record<number, string>>({});

  // Loads the full team list again from the server, after the page opens and after every save.
  async function reloadMembers() {
    try {
      setMembers(await fetchAllMembers(userId));
      setLoadError("");
    } catch (error) {
      setLoadError((error as Error).message);
    }
  }

  // Loads the full team list when the page opens.
  useEffect(() => {
    fetchAllMembers(userId)
      .then(setMembers)
      .catch((error: Error) => setLoadError(error.message));
  }, [userId]);

  // Shows an email error beside one row's field, or clears it when the message is empty.
  function setEmailError(memberId: number, message: string) {
    setEmailErrors((current) => ({ ...current, [memberId]: message }));
  }

  // Saves the email typed in a row when the field is left. An empty field clears the email.
  // If the server refuses, the field goes back to the saved email and the error shows beside it.
  async function saveEmail(member: Member, emailField: HTMLInputElement) {
    const email = emailField.value.trim() === "" ? null : emailField.value;
    if (email === member.email) return;
    try {
      await updateMember(userId, member.id, { email });
      setEmailError(member.id, "");
    } catch (error) {
      emailField.value = member.email ?? "";
      setEmailError(member.id, (error as Error).message);
    }
    await reloadMembers();
  }

  // Saves one change of a row's first name, full name, role or colour. If the server refuses, its message is the
  // toast and resetControl puts the field back to the saved value.
  async function saveMemberField(memberId: number, update: MemberUpdate, resetControl: () => void) {
    try {
      await updateMember(userId, memberId, update);
    } catch (error) {
      resetControl();
      setToast({ message: (error as Error).message });
    }
    await reloadMembers();
  }

  // Saves the first name typed in a row when the field is left (legacy mset). An empty name is sent too, so the
  // server's "Give a first name." shows and the field goes back.
  function saveName(member: Member, nameField: HTMLInputElement) {
    if (nameField.value.trim() === member.name) return;
    saveMemberField(member.id, { name: nameField.value }, () => (nameField.value = member.name));
  }

  // Saves the full name typed in a row when the field is left. An empty field clears it (the first name shows instead).
  function saveFullName(member: Member, fullNameField: HTMLInputElement) {
    if (fullNameField.value.trim() === member.fullName) return;
    saveMemberField(member.id, { fullName: fullNameField.value }, () => (fullNameField.value = member.fullName));
  }

  // Saves the role picked in a row's select.
  function saveRole(member: Member, roleSelect: HTMLSelectElement) {
    saveMemberField(member.id, { role: RoleSchema.parse(roleSelect.value) }, () => (roleSelect.value = member.role));
  }

  // Watches a colour input for its native change event, which fires once the picker closes, so dragging in the
  // picker does not save every shade. React's onChange fires on every shade. Returns the cleanup for React.
  function watchColourInput(member: Member, colourInput: HTMLInputElement | null) {
    if (!colourInput) return;
    // Saves the colour now in the input, or puts the saved colour back if the server refuses it.
    const saveColour = () => saveMemberField(member.id, { color: colourInput.value }, () => (colourInput.value = member.color));
    colourInput.addEventListener("change", saveColour);
    return () => colourInput.removeEventListener("change", saveColour);
  }

  // Swaps a member with the one above (direction -1) or below (direction 1), like legacy mmove: the member gets the
  // other's place number and the other gets theirs, in two saves.
  async function moveMember(memberIndex: number, direction: -1 | 1) {
    const otherIndex = memberIndex + direction;
    if (otherIndex < 0 || otherIndex >= members!.length) return;
    try {
      await updateMember(userId, members![memberIndex].id, { order: otherIndex + 1 });
      await updateMember(userId, members![otherIndex].id, { order: memberIndex + 1 });
    } catch (error) {
      setToast({ message: (error as Error).message });
    }
    await reloadMembers();
  }

  // Removes an active member from the team, or brings a removed member back, with the legacy toast.
  // If the server refuses, its error text is the toast instead.
  async function toggleActive(member: Member) {
    try {
      await updateMember(userId, member.id, { active: !member.active });
      setToast({ message: member.active ? `${member.name} removed from the team` : `${member.name} is back on the team` });
    } catch (error) {
      setToast({ message: (error as Error).message });
    }
    await reloadMembers();
  }

  return (
    <section>
      <PageHeader
        kicker="Admin"
        title="Team & permissions"
        subtitle={
          isAdmin
            ? "Who is on the team, their role, and what each role can do. Amit (Admin) can do everything."
            : "Who is on the team and what each role can do. Only Amit changes these."
        }
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!members && !loadError && <p className="muted">Loading team…</p>}
      {members && (
        <section className="panel">
          <h3 className="panel-heading">
            Team members <small className="muted">first names are used everywhere in the app</small>
          </h3>
          <table className="team-list">
            <tbody>
              {members.map((member, memberIndex) => (
                <tr key={member.id} className={member.active ? undefined : "removed-member"}>
                  <td className="team-member-name">
                    <span className="avatar" style={{ background: member.color }} aria-hidden="true">
                      {findInitials(member.name)}
                    </span>{" "}
                    {member.fullName}
                  </td>
                  <td>
                    <input
                      key={member.name}
                      className="team-name-field"
                      type="text"
                      aria-label="First name"
                      defaultValue={member.name}
                      disabled={!isAdmin}
                      onBlur={(event) => saveName(member, event.target)}
                    />
                  </td>
                  <td>
                    <input
                      key={member.fullName}
                      className="team-name-field"
                      type="text"
                      aria-label="Full name"
                      placeholder="Full name"
                      defaultValue={member.fullName}
                      disabled={!isAdmin}
                      onBlur={(event) => saveFullName(member, event.target)}
                    />
                  </td>
                  <td>
                    <select key={member.role} aria-label="Role" defaultValue={member.role} disabled={!isAdmin} onChange={(event) => saveRole(member, event.target)}>
                      {RoleSchema.options.map((role) => (
                        <option key={role} value={role}>
                          {roleLabels[role]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      key={member.color}
                      className="team-colour-field"
                      type="color"
                      aria-label="Colour"
                      defaultValue={member.color}
                      disabled={!isAdmin}
                      ref={(colourInput) => watchColourInput(member, colourInput)}
                    />
                  </td>
                  <td>
                    <input
                      key={member.email ?? ""}
                      aria-label="Email"
                      aria-describedby={`email-error-${member.id}`}
                      type="email"
                      defaultValue={member.email ?? ""}
                      disabled={!isAdmin}
                      onBlur={(event) => saveEmail(member, event.target)}
                    />
                    <span id={`email-error-${member.id}`} className="field-error" role="alert">
                      {emailErrors[member.id]}
                    </span>
                  </td>
                  <td className="team-member-actions">
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Move up ${member.name}`}
                      disabled={!isAdmin || memberIndex === 0}
                      onClick={() => moveMember(memberIndex, -1)}
                    >
                      ↑
                    </button>{" "}
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Move down ${member.name}`}
                      disabled={!isAdmin}
                      onClick={() => moveMember(memberIndex, 1)}
                    >
                      ↓
                    </button>{" "}
                    {isAdmin && member.id !== ownMemberId && (
                      <button type="button" className={member.active ? "link-button danger" : "link-button"} onClick={() => toggleActive(member)}>
                        {member.active ? "Remove from team" : "Reactivate"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {isAdmin && <AddMemberRow userId={userId} onAdded={reloadMembers} setToast={setToast} />}
        </section>
      )}
      {members && <ManagersPanel userId={userId} members={members} isAdmin={isAdmin} onSaved={reloadMembers} setToast={setToast} />}
      <PermissionMatrix userId={userId} isAdmin={isAdmin} setToast={setToast} />
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
