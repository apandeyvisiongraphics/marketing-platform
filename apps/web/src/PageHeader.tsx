import type { ReactNode } from "react";

// The legacy page header (head(), legacy line 1513): a small Michroma kicker, the page title, an optional subtitle,
// and the page's buttons on the right.
export function PageHeader({ kicker, title, subtitle, actions }: { kicker: string; title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <p className="kicker">{kicker}</p>
        <h2 className="page-title">{title}</h2>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </header>
  );
}
