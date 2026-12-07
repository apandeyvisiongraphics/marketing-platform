import { useEffect, useState } from "react";
import type { User } from "@platform/shared";
import { fetchDevUsers, fetchMe } from "./api";

// The first screen: choose a test user and see who the server says you are.
// Real screens replace this one as artifacts are moved over.
export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [me, setMe] = useState<User | null>(null);

  // Loads the test users once when the page opens.
  useEffect(() => {
    fetchDevUsers().then(setUsers);
  }, []);

  // Signs in as the chosen user by asking the server for their details.
  async function signInAs(userId: number) {
    setMe(await fetchMe(userId));
  }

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
      {me && (
        <p>
          Signed in as {me.name} ({me.role})
        </p>
      )}
    </main>
  );
}
