import { useEffect, useState } from "react";
import type { Me, User } from "@platform/shared";
import { fetchDevUsers, fetchMe } from "./api";
import { homePage, SideMenu, type MenuPage } from "./SideMenu";
import { TeamPage } from "./TeamPage";
import { ThemeSwitch } from "./ThemeSwitch";

// The app shell from the legacy page: the left menu, the top bar and the open page.
// Choose a test user in "Dev user" to sign in; the account status from the server decides what shows.
// Pages not built yet show "Coming soon".
export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [signInError, setSignInError] = useState("");
  const [currentPage, setCurrentPage] = useState<MenuPage>(homePage);

  // Loads the test users once when the page opens.
  useEffect(() => {
    fetchDevUsers().then(setUsers);
  }, []);

  // Signs in as the chosen user by asking the server for their details, starting on Home.
  async function signInAs(userId: number) {
    setCurrentPage(homePage);
    setSignInError("");
    try {
      setMe(await fetchMe(userId));
    } catch (error) {
      setMe(null);
      setSignInError((error as Error).message);
    }
  }

  return (
    <div className="shell">
      <SideMenu me={me} currentPage={currentPage} onOpenPage={setCurrentPage} />
      <main className="page">
        <div className="top-bar">
          {/* Brand filter placeholder (F29): it lists only "All brands" and changes nothing; slice 4 wires it up. */}
          <label className="top-bar-field">
            Brand
            <select aria-label="Brand shown across the app">
              <option>All brands</option>
            </select>
          </label>
          <span className="top-bar-spacer" />
          <label className="top-bar-field">
            Dev user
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
          </label>
          <ThemeSwitch />
        </div>
        {signInError && (
          <p className="banner" role="alert">
            {signInError}
          </p>
        )}
        {me?.status === "unlinked" && <p className="banner">No team member is linked to this email.</p>}
        {me?.status === "inactive" && <p className="banner">Your access is turned off. Please contact an admin.</p>}
        {me?.status === "linked" && currentPage.id === "perms" && <TeamPage userId={me.user.id} ownMemberId={me.memberId!} />}
        {me?.status === "linked" && currentPage.id !== "perms" && (
          <section className="empty-state">
            <h2>{currentPage.title}</h2>
            <p>Coming soon</p>
          </section>
        )}
      </main>
    </div>
  );
}
