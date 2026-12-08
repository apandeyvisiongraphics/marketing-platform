import type { ReactNode } from "react";
import type { Me } from "@platform/shared";

// One page in the left menu. id is the legacy page key, title the legacy menu name, icon the legacy SVG drawing.
// badge marks where the legacy menu shows a count ("count") or a Due/Late flag ("warning").
type MenuPage = { id: string; title: string; icon: ReactNode; badge?: "count" | "warning"; adminOnly?: boolean };

// The open page and the menu section it sits in (the section is the page's kicker).
export type OpenPage = { page: MenuPage; section: string };

// The legacy "review" icon, used by Review queue and Reports.
const reviewIcon = (
  <>
    <path d="M9 11l3 3 8-8" />
    <path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" />
  </>
);

// Home, the first page of the Workspace section.
const homePage: MenuPage = {
  id: "home",
  title: "Home",
  icon: (
    <>
      <path d="M3 11l9-7 9 7" />
      <path d="M5 10v10h14V10" />
      <path d="M10 20v-6h4v6" />
    </>
  ),
};

// The page the app opens on after signing in.
export const homeOpenPage: OpenPage = { page: homePage, section: "Workspace" };

// The Launch pages of the legacy menu, in its order and groups (VIEWS at line 1155, the pages added at lines 3412-3413,
// 4017-4019 and 4411, drawn by the final menu at line 5001, which moves Settings to "More").
// Icons are the legacy ICON drawings (line 1139; shield at line 4021, bars at line 4410), drawn at 17px (line 4998).
// Wave 2 and 3 pages are left out: Plan, Email & Teams, Team dashboards, Content calendar, Leads & engagement,
// Website health, Executive dashboard, Brand performance and Activity history.
const menuSections: { heading: string; pages: MenuPage[] }[] = [
  {
    heading: homeOpenPage.section,
    pages: [
      homePage,
      // Badge placeholder (F58): unread notifications; slice 7 (Discussion and inbox) wires it up.
      {
        id: "inbox",
        title: "Inbox",
        icon: (
          <>
            <path d="M4 13l2.5-7h11L20 13" />
            <path d="M4 13v6h16v-6h-5a3 3 0 0 1-6 0z" />
          </>
        ),
        badge: "count",
      },
      // Badge placeholder (F58): my open work; slice 4 (Work plan and projects, My work) wires it up.
      {
        id: "my-work",
        title: "My work",
        icon: (
          <>
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
          </>
        ),
        badge: "count",
      },
      // Badge placeholder (F58): check-in Due or Late; slice 3 (Check-ins) wires it up.
      {
        id: "check-in",
        title: "Daily check-in",
        icon: (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M8 12.5l2.7 2.7L16.5 9.5" />
          </>
        ),
        badge: "warning",
      },
    ],
  },
  {
    heading: "Plan",
    pages: [
      {
        id: "goals",
        title: "Goals",
        icon: (
          <>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="5" />
            <circle cx="12" cy="12" r="1.5" />
          </>
        ),
      },
      {
        id: "work-plan",
        title: "Work plan",
        icon: (
          <>
            <path d="M4 9a6 6 0 0 1 6-6h7l-3-2M20 15a6 6 0 0 1-6 6H7l3 2" />
            <path d="M17 3l3 3-3 3M7 21l-3-3 3-3" />
          </>
        ),
      },
      { id: "projects", title: "Projects", icon: <path d="M4 6h9M8 12h12M6 18h8" /> },
      // Badge placeholder (F58): new requests; slice 5 (Pipeline) wires it up.
      { id: "pipeline", title: "Pipeline", icon: <path d="M4 4h16l-6 8v6l-4 2v-8z" />, badge: "count" },
      // Badge (F58): the number of items waiting for review.
      { id: "review", title: "Review queue", icon: reviewIcon, badge: "count" },
    ],
  },
  {
    heading: "Measure",
    pages: [
      { id: "kpis", title: "KPIs", icon: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /> },
      {
        id: "output",
        title: "Output dashboard",
        icon: (
          <>
            <rect x="3" y="12" width="4" height="8" rx="1" />
            <rect x="10" y="7" width="4" height="13" rx="1" />
            <rect x="17" y="3" width="4" height="17" rx="1" />
          </>
        ),
      },
      { id: "reports", title: "Reports", icon: reviewIcon },
    ],
  },
  {
    heading: "Admin",
    pages: [
      {
        id: "perms",
        title: "Team & permissions",
        icon: <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />,
        adminOnly: true,
      },
    ],
  },
  {
    heading: "More",
    pages: [
      {
        id: "setup",
        title: "Settings",
        icon: (
          <>
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </>
        ),
      },
    ],
  },
];

// Finds the page with this legacy key and its section, from an address like #work-plan (F49). Returns null for any other text.
export function findOpenPage(pageId: string): OpenPage | null {
  for (const section of menuSections) {
    const page = section.pages.find((each) => each.id === pageId);
    if (page) return { page, section: section.heading };
  }
  return null;
}

// The legacy left menu (the rail): the brand mark, the Launch pages in their groups, and who is signed in.
// The pages show only for a linked account, and Team & permissions only for an admin.
// Each page is a link to its address (#<page>), which the app follows.
// The Review queue shows how many items wait for review: plain for admins, amber for everyone else (legacy line 4995).
export function SideMenu({ me, currentPageId, reviewCount }: { me: Me | null; currentPageId: string; reviewCount: number | null }) {
  const isLinked = me?.status === "linked";
  const isAdmin = isLinked && me.role === "admin";
  const visibleSections = menuSections
    .map((section) => ({ ...section, pages: section.pages.filter((page) => isAdmin || !page.adminOnly) }))
    .filter((section) => section.pages.length > 0);

  return (
    <nav className="side-menu" aria-label="Main menu">
      <div className="side-menu-brand">
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <polygon points="2,4 38,4 20,36" fill="none" stroke="#fff" strokeWidth="4" />
          <polygon points="12,12 28,12 20,26" fill="#8ac202" />
        </svg>
        <div className="side-menu-wordmark">
          <h1>Marketing Desk</h1>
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
                  aria-current={page.id === currentPageId ? "page" : undefined}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    {page.icon}
                  </svg>
                  <span className="side-menu-item-name">{page.title}</span>
                  {page.id === "review" ? (
                    <span className={`side-menu-badge ${isAdmin ? "count" : "warning"}`}>{reviewCount || ""}</span>
                  ) : (
                    page.badge && <span className={`side-menu-badge ${page.badge}`} />
                  )}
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
