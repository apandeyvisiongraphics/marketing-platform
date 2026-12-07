import { useEffect, useState } from "react";
import type { Member, MemberUpdate } from "@platform/shared";
import { fetchAllMembers, updateMember } from "./api";
import { PageHeader } from "./PageHeader";

// The admin's Team & permissions page (slice 1): every member, removed ones included,
// with their email to change or clear and a button to remove them from the team or bring them back.
// The signed-in admin's own row has no remove button.
export function TeamPage({ userId, ownMemberId }: { userId: number; ownMemberId: number }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [emailErrors, setEmailErrors] = useState<Record<number, string>>({});

  // Loads the full team list when the page opens.
  useEffect(() => {
    fetchAllMembers(userId)
      .then(setMembers)
      .catch((error: Error) => setLoadError(error.message));
  }, [userId]);

  // Hides the toast 3.6 seconds after it shows, like the final legacy toast without Undo (legacy line 4966).
  // Each toast is a new object, so every toast starts the wait again, even one with the same text.
  useEffect(() => {
    if (!toast) return;
    const hideTimer = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(hideTimer);
  }, [toast]);

  // Shows an email error beside one row's field, or clears it when the message is empty.
  function setEmailError(memberId: number, message: string) {
    setEmailErrors((current) => ({ ...current, [memberId]: message }));
  }

  // Sends one change to the server, puts the saved member in the list and clears that row's email error.
  // Throws the server's error so the caller can show it where it belongs.
  async function saveMemberChange(memberId: number, update: MemberUpdate) {
    const savedMember = await updateMember(userId, memberId, update);
    setMembers((current) => current!.map((member) => (member.id === savedMember.id ? savedMember : member)));
    setEmailError(memberId, "");
  }

  // Saves the email typed in a row when the field is left. An empty field clears the email.
  // If the server refuses, the field goes back to the saved email and the error shows beside it.
  async function saveEmail(member: Member, emailField: HTMLInputElement) {
    const email = emailField.value.trim() === "" ? null : emailField.value;
    if (email === member.email) return;
    try {
      await saveMemberChange(member.id, { email });
    } catch (error) {
      emailField.value = member.email ?? "";
      setEmailError(member.id, (error as Error).message);
    }
  }

  // Removes an active member from the team, or brings a removed member back, with the legacy toast.
  // If the server refuses, its error text is the toast instead.
  async function toggleActive(member: Member) {
    try {
      await saveMemberChange(member.id, { active: !member.active });
      setToast({ message: member.active ? `${member.name} removed from the team` : `${member.name} is back on the team` });
    } catch (error) {
      setToast({ message: (error as Error).message });
    }
  }

  return (
    <section>
      <PageHeader
        kicker="Admin"
        title="Team & permissions"
        subtitle="Who is on the team, their role, and what each role can do. Amit (Admin) can do everything."
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!members && !loadError && <p className="muted">Loading team…</p>}
      {members && (
        <section className="panel">
          <h3 className="panel-heading">Team members</h3>
          <table className="team-list">
            <tbody>
              {members.map((member) => (
                <tr key={member.id} className={member.active ? undefined : "removed-member"}>
                  <td className="team-member-name">{member.fullName}</td>
                  <td>
                    <input
                      key={member.email ?? ""}
                      aria-label="Email"
                      aria-describedby={`email-error-${member.id}`}
                      type="email"
                      defaultValue={member.email ?? ""}
                      onBlur={(event) => saveEmail(member, event.target)}
                    />
                    <span id={`email-error-${member.id}`} className="field-error" role="alert">
                      {emailErrors[member.id]}
                    </span>
                  </td>
                  <td className="team-member-actions">
                    {member.id !== ownMemberId && (
                      <button type="button" className={member.active ? "link-button danger" : "link-button"} onClick={() => toggleActive(member)}>
                        {member.active ? "Remove from team" : "Reactivate"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p className="toast" role="status">
        {toast?.message}
      </p>
    </section>
  );
}
