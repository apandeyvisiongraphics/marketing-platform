// The legacy page header (head(), legacy line 1513): a small Michroma kicker, the page title and an optional subtitle.
export function PageHeader({ kicker, title, subtitle }: { kicker: string; title: string; subtitle?: string }) {
  return (
    <header className="page-header">
      <p className="kicker">{kicker}</p>
      <h2 className="page-title">{title}</h2>
      {subtitle && <p className="page-subtitle">{subtitle}</p>}
    </header>
  );
}
