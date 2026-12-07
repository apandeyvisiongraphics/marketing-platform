import type { MouseEvent } from "react";
import type { Me } from "@platform/shared";

// One page in the left menu. id is the legacy page key, title the legacy menu name.
// badge marks where the legacy menu shows a count ("count") or a Due/Late flag ("warning").
export type MenuPage = { id: string; title: string; badge?: "count" | "warning"; adminOnly?: boolean };

// The page the app opens on after signing in.
export const homePage: MenuPage = { id: "home", title: "Home" };

// The Launch pages of the legacy menu, in its order and groups (VIEWS at line 1155, the pages added at lines 3412-3413,
// 4017-4019 and 4411, drawn by the final menu at line 5001, which moves Settings to "More").
// Wave 2 and 3 pages are left out: Plan, Email & Teams, Team dashboards, Content calendar, Leads & engagement,
// Website health, Executive dashboard, Brand performance and Activity history.
const menuSections: { heading: string; pages: MenuPage[] }[] = [
  {
    heading: "Workspace",
    pages: [
      homePage,
      // Badge placeholder (F58): unread notifications; slice 7 (Discussion and inbox) wires it up.
      { id: "inbox", title: "Inbox", badge: "count" },
      // Badge placeholder (F58): my open work; slice 4 (Work plan and projects, My work) wires it up.
      { id: "my-work", title: "My work", badge: "count" },
      // Badge placeholder (F58): check-in Due or Late; slice 3 (Check-ins) wires it up.
      { id: "check-in", title: "Daily check-in", badge: "warning" },
    ],
  },
  {
    heading: "Plan",
    pages: [
      { id: "goals", title: "Goals" },
      { id: "work-plan", title: "Work plan" },
      { id: "projects", title: "Projects" },
      // Badge placeholder (F58): new requests; slice 5 (Pipeline) wires it up.
      { id: "pipeline", title: "Pipeline", badge: "count" },
      // Badge placeholder (F58): items that need review; slice 2 (Items and drawer, F5) wires it up.
      { id: "review", title: "Review queue", badge: "count" },
    ],
  },
  {
    heading: "Measure",
    pages: [
      { id: "kpis", title: "KPIs" },
      { id: "output", title: "Output dashboard" },
      { id: "reports", title: "Reports" },
    ],
  },
  { heading: "Admin", pages: [{ id: "perms", title: "Team & permissions", adminOnly: true }] },
  { heading: "More", pages: [{ id: "setup", title: "Settings" }] },
];

// The legacy left menu (the rail): the brand mark, the Launch pages in their groups, and who is signed in.
// The pages show only for a linked account, and Team & permissions only for an admin.
export function SideMenu({ me, currentPage, onOpenPage }: { me: Me | null; currentPage: MenuPage; onOpenPage: (page: MenuPage) => void }) {
  const isLinked = me?.status === "linked";
  const isAdmin = isLinked && me.role === "admin";
  const visibleSections = menuSections
    .map((section) => ({ ...section, pages: section.pages.filter((page) => isAdmin || !page.adminOnly) }))
    .filter((section) => section.pages.length > 0);

  // Opens the clicked page in place, since there is no router yet.
  function openPage(event: MouseEvent, page: MenuPage) {
    event.preventDefault();
    onOpenPage(page);
  }

  return (
    <nav className="side-menu" aria-label="Main menu">
      <div className="side-menu-brand">
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <polygon points="2,4 38,4 20,36" fill="none" stroke="#fff" strokeWidth="4" />
          <polygon points="12,12 28,12 20,26" fill="#8ac202" />
        </svg>
        <div className="side-menu-wordmark">
          <h1>Marketing Platform</h1>
          <span>Vision Graphics</span>
        </div>
      </div>
      {isLinked && (
        <div className="side-menu-pages">
          {visibleSections.map((section) => (
            <div key={section.heading}>
              <p className="side-menu-heading">{section.heading}</p>
              {section.pages.map((page) => (
                <a
                  key={page.id}
                  className="side-menu-item"
                  href={`#${page.id}`}
                  aria-current={page.id === currentPage.id ? "page" : undefined}
                  onClick={(event) => openPage(event, page)}
                >
                  <span className="side-menu-item-name">{page.title}</span>
                  {page.badge && <span className={`side-menu-badge ${page.badge}`} />}
                </a>
              ))}
            </div>
          ))}
        </div>
      )}
      {me && (
        <p className="side-menu-account">
          Signed in as <b>{me.user.name}</b>
        </p>
      )}
    </nav>
  );
}
