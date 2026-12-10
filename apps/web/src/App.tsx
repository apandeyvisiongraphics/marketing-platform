import { useEffect, useState } from "react";
import type { Item, ListValue, Me, Notification, Prefs, Settings, User } from "@platform/shared";
import { fetchDevUsers, fetchItems, fetchMe, fetchNotifications, fetchRequests, fetchSettings, findIdByLegacyId } from "./api";
import { CheckinPage } from "./CheckinPage";
import { GoalsPage } from "./GoalsPage";
import { HomePage } from "./HomePage";
import { InboxPage } from "./InboxPage";
import { emptyFilters, type ItemFilters } from "./itemFilters";
import { listOptions } from "./options";
import { ItemListPage } from "./ItemListPage";
import { KpisPage } from "./KpisPage";
import { MyWorkPage } from "./MyWorkPage";
import { OutputPage } from "./OutputPage";
import { PageHeader } from "./PageHeader";
import { PipelinePage } from "./PipelinePage";
import { ReportsPage } from "./ReportsPage";
import { ReviewQueuePage } from "./ReviewQueuePage";
import { SettingsPage } from "./SettingsPage";
import { findOpenPage, homeOpenPage, SideMenu, type OpenPage } from "./SideMenu";
import { TeamPage } from "./TeamPage";
import { ThemeSwitch } from "./ThemeSwitch";
import { readTextPref, usePrefs } from "./usePrefs";

// The pages that list items (Daily check-in and My work among them) and so can show an item's drawer, and the one an item link opens on otherwise.
const itemListPageIds = ["work-plan", "projects", "review", "check-in", "my-work"];

// How often the items behind the menu's review count and check-in badge are fetched again, like the pages' data (spec section 5, Q9).
const menuItemsRefreshMilliseconds = 15_000;
const workPlanPage = findOpenPage("work-plan")!;
const pipelinePage = findOpenPage("pipeline")!;
const goalsPage = findOpenPage("goals")!;

// The pages that show an item's drawer over themselves without listing items: work made from a request or a goal opens
// there, and work opened from the Inbox.
const itemDrawerPageIds = ["pipeline", "goals", "inbox"];

// The record type of each record address, as the legacy lookup route names it.
const legacyLookupTypes = { item: "items", goal: "goals", request: "requests" } as const;

// The pages the top-bar brand does not filter, which say so while a brand is chosen (legacy gBar, line 3905).
// KPIs, the Output dashboard and Reports are among them because their routes have no brand (slice 9 brief, decision 9).
const everyBrandPageIds = ["check-in", "inbox", "setup", "perms", "kpis", "output", "reports"];

// Reads the address after "#", for example "work-plan", "item-12" or "item-it-abc".
// A malformed address such as "#%E0" cannot be decoded, so it is read as empty: an unknown address.
function readAddress(): string {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return "";
  }
}

// Chooses the page for an address (F49): #<page> is that page; #item-… stays on the open page when it lists items or is
// the Pipeline, Goals or Inbox (work made by "Convert to work" or opened from a goal or the Inbox shows over it), otherwise it opens the
// Work plan; #request-… opens the Pipeline; #goal-… opens Goals; anything else keeps the open page.
function choosePage(address: string, current: OpenPage): OpenPage {
  const page = findOpenPage(address);
  if (page) return page;
  if (address.startsWith("request-")) return pipelinePage;
  if (address.startsWith("goal-")) return goalsPage;
  if (!address.startsWith("item-") || itemListPageIds.includes(current.page.id) || itemDrawerPageIds.includes(current.page.id)) return current;
  return workPlanPage;
}

// The app shell from the legacy page: the left menu, the top bar and the open page.
// Choose a test user in "Dev user" to sign in; the account status from the server decides what shows.
// The address names the page (#work-plan) and the open item (#item-12), goal (#goal-4) or request (#request-3), so links and reloads keep both.
export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [signInError, setSignInError] = useState("");
  const [address, setAddress] = useState(readAddress);
  const [openPage, setOpenPage] = useState(() => choosePage(readAddress(), homeOpenPage));
  const [openItemId, setOpenItemId] = useState<number | null>(null);
  const [openRequestId, setOpenRequestId] = useState<number | null>(null);
  const [openGoalId, setOpenGoalId] = useState<number | null>(null);
  const [linkError, setLinkError] = useState("");
  const [menuItems, setMenuItems] = useState<Item[] | null>(null);
  const [newRequestCount, setNewRequestCount] = useState<number | null>(null);
  const [checkinSettings, setCheckinSettings] = useState<Settings["checkin"] | null>(null);
  const [brands, setBrands] = useState<ListValue[]>([]);
  const [notifications, setNotifications] = useState<Notification[] | null>(null);
  const [notificationsError, setNotificationsError] = useState("");
  // Counts the times the Inbox read notifications, so they are fetched again at once for the badge.
  const [notificationReadCount, setNotificationReadCount] = useState(0);
  // The filters the Work plan starts with: Kind "One-off task" after Home's "Open tasks", else none.
  const [workPlanStartFilters, setWorkPlanStartFilters] = useState<ItemFilters>(emptyFilters);
  const { prefs: prefsState, prefsError, setPref } = usePrefs(me?.status === "linked" ? me.user.id : null);

  // Forgets the "Open tasks" filter once another page opens, so the Work plan opened later from the menu starts with none.
  useEffect(() => {
    if (openPage.page.id !== "work-plan") setWorkPlanStartFilters(emptyFilters);
  }, [openPage]);

  // Loads the test users once when the page opens.
  useEffect(() => {
    fetchDevUsers().then(setUsers);
  }, []);

  // Follows the address whenever it changes: a menu link, a row, the drawer's arrows or the browser's back button.
  useEffect(() => {
    // Reads the new address and opens its page.
    function followAddress() {
      const newAddress = readAddress();
      setAddress(newAddress);
      setOpenPage((current) => choosePage(newAddress, current));
    }
    addEventListener("hashchange", followAddress);
    return () => removeEventListener("hashchange", followAddress);
  }, []);

  // Opens the item, goal or request an #item-…, #goal-… or #request-… address names, once a linked account is
  // signed in. A number is the record's id; other text is an old artifact id, found through the lookup route, and the
  // address is then rewritten to #item-<id>, #goal-<id> or #request-<id> (F49, Q45). An answer that comes back after
  // the address or the user changed is ignored.
  useEffect(() => {
    let cancelled = false;
    setLinkError("");
    setOpenItemId(null);
    setOpenGoalId(null);
    setOpenRequestId(null);
    const match = /^(item|goal|request)-(.+)$/.exec(address);
    if (!match || me?.status !== "linked") return;
    const recordType = match[1] as keyof typeof legacyLookupTypes;
    const reference = match[2];
    if (/^\d+$/.test(reference)) {
      const openRecord = { item: setOpenItemId, goal: setOpenGoalId, request: setOpenRequestId }[recordType];
      openRecord(Number(reference));
      return;
    }
    findIdByLegacyId(me.user.id, legacyLookupTypes[recordType], reference)
      .then((recordId) => {
        if (!cancelled) location.replace(`#${recordType}-${recordId}`);
      })
      .catch((error: Error) => {
        if (!cancelled) setLinkError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [address, me]);

  // Fetches the items and requests behind the menu badges (F58, legacy renderRail, line 4986) while a linked account is
  // signed in: now, every 15 seconds, and whenever the address changes, so a review, a check-in or a new request shows
  // once the drawer closes. An answer for an earlier user or address is ignored; a failed fetch keeps the last badges.
  useEffect(() => {
    if (me?.status !== "linked") {
      setMenuItems(null);
      setNewRequestCount(null);
      return;
    }
    let stopped = false;
    const userId = me.user.id;

    // Fetches the items, and the requests to count those in stage New (decision 11), for the badges.
    function fetchMenuItems() {
      fetchItems(userId)
        .then((items) => {
          if (!stopped) setMenuItems(items);
        })
        .catch(() => {});
      fetchRequests(userId)
        .then((requests) => {
          if (!stopped) setNewRequestCount(requests.filter((request) => request.stage === "new").length);
        })
        .catch(() => {});
    }
    fetchMenuItems();
    const refreshTimer = setInterval(fetchMenuItems, menuItemsRefreshMilliseconds);
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [me, address]);

  // Forgets the last person's notifications when someone else signs in, so theirs never show for a moment.
  useEffect(() => {
    setNotifications(null);
    setNotificationsError("");
  }, [me]);

  // Fetches my notifications for the Inbox and its menu badge (F18, F58) while a linked account is signed in: now,
  // every 15 seconds, whenever the address changes and after the Inbox reads some. An answer for an earlier user is
  // ignored; a failed fetch keeps the last list and shows its error on the Inbox.
  useEffect(() => {
    if (me?.status !== "linked") return;
    let stopped = false;
    const userId = me.user.id;

    // Fetches the notifications and clears or keeps the error.
    function fetchMyNotifications() {
      fetchNotifications(userId)
        .then((loaded) => {
          if (stopped) return;
          setNotifications(loaded);
          setNotificationsError("");
        })
        .catch((error: Error) => {
          if (!stopped) setNotificationsError(error.message);
        });
    }
    fetchMyNotifications();
    const refreshTimer = setInterval(fetchMyNotifications, menuItemsRefreshMilliseconds);
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [me, address, notificationReadCount]);

  // Fetches the check-in due time and work days for the menu's check-in badge and countdown, and the brands for the
  // top-bar Brand select, once a linked account signs in. An answer for an earlier user is ignored; while it is missing
  // or failed, the badge and countdown stay hidden and the select lists only "All brands".
  useEffect(() => {
    setCheckinSettings(null);
    setBrands([]);
    if (me?.status !== "linked") return;
    let stopped = false;
    fetchSettings(me.user.id)
      .then((settings) => {
        if (stopped) return;
        setCheckinSettings(settings.checkin);
        setBrands(settings.brands);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [me]);

  // Signs in as the chosen user by asking the server for their details. The address stays, so a link opened first still works.
  async function signInAs(userId: number) {
    setSignInError("");
    try {
      setMe(await fetchMe(userId));
    } catch (error) {
      setMe(null);
      setSignInError((error as Error).message);
    }
  }

  // Opens an item by putting it in the address.
  function openItem(itemId: number) {
    location.hash = `item-${itemId}`;
  }

  // Opens a pipeline request by putting it in the address.
  function openRequest(requestId: number) {
    location.hash = `request-${requestId}`;
  }

  // Opens the Work plan showing one-off tasks only, for Home's "Open tasks" (legacy goTo with kind=task, line 2103).
  function openWorkPlanTasks() {
    setWorkPlanStartFilters({ ...emptyFilters, kind: "task" });
    location.hash = "work-plan";
  }

  // Closes the item, goal or request drawer by putting the open page back in the address.
  function closeItem() {
    location.hash = openPage.page.id;
  }

  const chosenBrand = prefsState ? readTextPref(prefsState, "gBrand", "") : "";
  const brand = brands.some((value) => value.id === chosenBrand) ? chosenBrand : "";

  // Draws the open page for a linked account. Team & permissions is read-only for non-admins (slice 8, decision 16).
  function renderPage(me: Me, prefs: Prefs["prefs"]) {
    if (openPage.page.id === "perms") return <TeamPage userId={me.user.id} ownMemberId={me.memberId!} isAdmin={me.role === "admin"} />;
    if (openPage.page.id === "home") return <HomePage key={me.user.id} me={me} setPref={setPref} onOpenOpenTasks={openWorkPlanTasks} />;
    if (openPage.page.id === "setup") return <SettingsPage key={me.user.id} me={me} />;
    if (openPage.page.id === "kpis") return <KpisPage key={me.user.id} me={me} prefs={prefs} setPref={setPref} />;
    if (openPage.page.id === "output") return <OutputPage key={me.user.id} me={me} />;
    if (openPage.page.id === "reports") return <ReportsPage key={me.user.id} me={me} />;
    if (openPage.page.id === "check-in") {
      return <CheckinPage key={me.user.id} me={me} openItemId={openItemId} onOpenItem={openItem} onCloseItem={closeItem} />;
    }
    if (openPage.page.id === "my-work") {
      return <MyWorkPage key={me.user.id} me={me} openItemId={openItemId} onOpenItem={openItem} onCloseItem={closeItem} prefs={prefs} setPref={setPref} />;
    }
    if (openPage.page.id === "inbox") {
      return (
        <InboxPage
          key={me.user.id}
          me={me}
          notifications={notifications}
          notificationsError={notificationsError}
          onNotificationsRead={() => setNotificationReadCount((count) => count + 1)}
          openItemId={openItemId}
          onOpenItem={openItem}
          onCloseItem={closeItem}
          prefs={prefs}
          setPref={setPref}
        />
      );
    }
    if (openPage.page.id === "review") {
      return <ReviewQueuePage key={me.user.id} me={me} brand={brand} openItemId={openItemId} onOpenItem={openItem} onCloseItem={closeItem} />;
    }
    if (openPage.page.id === "goals") {
      return (
        <GoalsPage
          key={me.user.id}
          me={me}
          brand={brand}
          openGoalId={openGoalId}
          openItemId={openItemId}
          onOpenItem={openItem}
          onCloseDrawer={closeItem}
          prefs={prefs}
          setPref={setPref}
        />
      );
    }
    if (openPage.page.id === "pipeline") {
      return (
        <PipelinePage
          key={me.user.id}
          me={me}
          brand={brand}
          openRequestId={openRequestId}
          openItemId={openItemId}
          onOpenRequest={openRequest}
          onOpenItem={openItem}
          onCloseDrawer={closeItem}
          prefs={prefs}
          setPref={setPref}
        />
      );
    }
    if (itemListPageIds.includes(openPage.page.id)) {
      return (
        <ItemListPage
          key={`${me.user.id}-${openPage.page.id}`}
          me={me}
          isProjects={openPage.page.id === "projects"}
          startFilters={openPage.page.id === "work-plan" ? workPlanStartFilters : emptyFilters}
          openItemId={openItemId}
          onOpenItem={openItem}
          onCloseItem={closeItem}
          brand={brand}
          prefs={prefs}
          setPref={setPref}
        />
      );
    }
    return (
      <section>
        <PageHeader kicker={openPage.section} title={openPage.page.title} />
        <p className="empty-state">Coming soon</p>
      </section>
    );
  }

  return (
    <div className="shell">
      <SideMenu
        me={me}
        currentPageId={openPage.page.id}
        unreadCount={notifications && notifications.filter((notification) => !notification.read).length}
        reviewCount={menuItems && menuItems.filter((item) => item.status === "review" && !item.archived).length}
        menuItems={menuItems}
        newRequestCount={newRequestCount}
        checkinSettings={checkinSettings}
      />
      <main className="page">
        <div className="top-bar">
          <label className="top-bar-field">
            Brand
            <select aria-label="Brand shown across the app" value={brand} onChange={(event) => setPref("gBrand", event.target.value)}>
              <option value="">All brands</option>
              {listOptions(brands, brand)}
            </select>
          </label>
          {brand && (
            <span className="top-bar-note">
              {everyBrandPageIds.includes(openPage.page.id)
                ? "This page shows every brand."
                : `Showing ${brands.find((value) => value.id === brand)!.name} only.`}{" "}
              <button type="button" className="link-button" onClick={() => setPref("gBrand", "")}>
                Show all brands
              </button>
            </span>
          )}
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
          <ThemeSwitch prefs={prefsState} prefsError={prefsError} setPref={setPref} />
        </div>
        {signInError && (
          <p className="banner" role="alert">
            {signInError}
          </p>
        )}
        {me?.status === "unlinked" && <p className="banner">No team member is linked to this email.</p>}
        {me?.status === "inactive" && <p className="banner">Your access is turned off. Please contact an admin.</p>}
        {me?.status === "linked" && linkError && (
          <p className="banner" role="alert">
            {linkError}
          </p>
        )}
        {me?.status === "linked" && prefsError && (
          <p className="banner" role="alert">
            {prefsError}
          </p>
        )}
        {me?.status === "linked" && !prefsState && <p className="muted">Loading…</p>}
        {me?.status === "linked" && prefsState && renderPage(me, prefsState)}
      </main>
    </div>
  );
}
