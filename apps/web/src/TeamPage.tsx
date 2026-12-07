import { useEffect, useState } from "react";
import type { Member, MemberUpdate } from "@platform/shared";
import { fetchAllMembers, updateMember } from "./api";

// The admin's Team & permissions page (slice 1): every member, removed ones included,
// with their email to change or clear and a button to remove them from the team or bring them back.
export function TeamPage({ userId }: { userId: number }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");

  // Loads the full team list when the page opens.
  useEffect(() => {
    fetchAllMembers(userId)
      .then(setMembers)
      .catch((error: Error) => setLoadError(error.message));
  }, [userId]);

  // Sends one change to the server, puts the saved member in the list and shows the toast (empty for none).
  // If the server refuses, its error text is shown instead.
  async function saveMemberChange(memberId: number, update: MemberUpdate, successToast: string) {
    try {
      const savedMember = await updateMember(userId, memberId, update);
      setMembers((current) => current!.map((member) => (member.id === savedMember.id ? savedMember : member)));
      setToast(successToast);
    } catch (error) {
      setToast((error as Error).message);
    }
  }

  // Saves the email typed in a row when the field is left. An empty field clears the email.
  function saveEmail(member: Member, typedEmail: string) {
    const email = typedEmail.trim() === "" ? null : typedEmail;
    if (email === member.email) return;
    saveMemberChange(member.id, { email }, "");
  }

  // Removes an active member from the team, or brings a removed member back, with the legacy toast.
  function toggleActive(member: Member) {
    const successToast = member.active ? `${member.name} removed from the team` : `${member.name} is back on the team`;
    saveMemberChange(member.id, { active: !member.active }, successToast);
  }

  return (
    <section>
      <h2>Team & permissions</h2>
      {loadError && <p role="alert">{loadError}</p>}
      {!members && !loadError && <p>Loading team…</p>}
      {members && (
        <table>
          <tbody>
            {members.map((member) => (
              <tr key={member.id}>
                <td>{member.fullName}</td>
                <td>
                  <input
                    key={member.email ?? ""}
                    aria-label="Email"
                    type="email"
                    defaultValue={member.email ?? ""}
                    onBlur={(event) => saveEmail(member, event.target.value)}
                  />
                </td>
                <td>
                  <button type="button" onClick={() => toggleActive(member)}>
                    {member.active ? "Remove from team" : "Reactivate"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p role="status">{toast}</p>
    </section>
  );
}
