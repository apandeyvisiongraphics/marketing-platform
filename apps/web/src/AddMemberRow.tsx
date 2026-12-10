import { useState, type FormEvent } from "react";
import { createMember } from "./api";
import type { ToastMessage } from "./Toast";

// The admin's "Add member" row under the team list (legacy madd, line 3098): first name, optional full name and
// optional email. The server keeps the first word as the first name. On success the fields empty and the toast says
// "<name> added."; if the server refuses, its message is the toast and the fields keep what was typed.
// The browser's own email check is off (noValidate), so the server's message is the one shown.
export function AddMemberRow({ userId, onAdded, setToast }: { userId: number; onAdded: () => Promise<void>; setToast: (toast: ToastMessage) => void }) {
  const [name, setName] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");

  // Sends the new member to the server. Empty optional fields are left out, so the server uses its defaults.
  async function addMember(event: FormEvent) {
    event.preventDefault();
    try {
      await createMember(userId, {
        name,
        fullName: fullName.trim() || undefined,
        email: email.trim() || undefined,
      });
      setToast({ message: `${name.trim()} added.` });
      setName("");
      setFullName("");
      setEmail("");
    } catch (error) {
      setToast({ message: (error as Error).message });
    }
    await onAdded();
  }

  return (
    <form className="add-row team-add-row" noValidate onSubmit={addMember}>
      <input type="text" aria-label="First name" placeholder="First name" value={name} onChange={(event) => setName(event.target.value)} />
      <input
        type="text"
        aria-label="Full name (optional)"
        placeholder="Full name (optional)"
        value={fullName}
        onChange={(event) => setFullName(event.target.value)}
      />
      <input type="email" aria-label="Email (optional)" placeholder="Email (optional)" value={email} onChange={(event) => setEmail(event.target.value)} />
      <button type="submit" className="btn primary">
        Add member
      </button>
    </form>
  );
}
