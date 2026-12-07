import { useEffect, useState, type MouseEvent } from "react";
import type { Me, User } from "@platform/shared";
import { fetchDevUsers, fetchMe } from "./api";
import { TeamPage } from "./TeamPage";

// The first screen: choose a test user and see who the server says you are.
// An admin also gets a link to the Team & permissions page. Real screens replace this one as artifacts are moved over.
export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [signInError, setSignInError] = useState("");
  const [showTeamPage, setShowTeamPage] = useState(false);

  // Loads the test users once when the page opens.
  useEffect(() => {
    fetchDevUsers().then(setUsers);
  }, []);

  // Signs in as the chosen user by asking the server for their details, starting on the first screen.
  async function signInAs(userId: number) {
    setShowTeamPage(false);
    setSignInError("");
    try {
      setMe(await fetchMe(userId));
    } catch (error) {
      setMe(null);
      setSignInError((error as Error).message);
    }
  }

  // Opens the Team page in place, since there is no router yet.
  function openTeamPage(event: MouseEvent) {
    event.preventDefault();
    setShowTeamPage(true);
  }

  const isLinkedAdmin = me?.status === "linked" && me.role === "admin";

  return (
    <main>
      <h1>Marketing Platform</h1>
      <select aria-label="Dev user" defaultValue="" onChange={(event) => signInAs(Number(event.target.value))}>
        <option value="" disabled>
          Choose a user
        </option>
        {users.map((user) => (
          <option key={user.id} value={user.id}>
            {user.name}
          </option>
        ))}
      </select>
      {signInError && <p role="alert">{signInError}</p>}
      {me && <p>Signed in as {me.user.name}</p>}
      {me?.status === "unlinked" && <p>No team member is linked to this email.</p>}
      {me?.status === "inactive" && <p>Your access is turned off. Please contact an admin.</p>}
      {isLinkedAdmin && (
        <nav>
          <a href="#team" onClick={openTeamPage}>
            Team & permissions
          </a>
        </nav>
      )}
      {isLinkedAdmin && showTeamPage && <TeamPage userId={me.user.id} ownMemberId={me.memberId!} />}
    </main>
  );
}
