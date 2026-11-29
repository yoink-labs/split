import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useLedger } from "./context";
import { type Group } from "./data";
import { memberBalances, useHomeMoney, useLedgerRates } from "./homeMoney";
import { SplitLogo, Avatar } from "./ui";
import { NavigationMenu } from "./picker";

const accountLinks = [
  { to: "/you", label: "Account & avatar", hint: "Profile, theme, payment handles" },
  { to: "/ai", label: "AI & CLI", hint: "Setup, connections, and tokens" },
  { to: "/import/splitwise", label: "Import from Splitwise", hint: "Bring over a CSV export" },
  { to: "/convert", label: "Currency converter", hint: "Daily and manual rates" },
  { to: "/join", label: "Join with a code", hint: "Accept an invite" },
];

function AccountMenu({ name, avatarURL, onNavigate }: { name: string; avatarURL?: string | null; onNavigate: () => void }) {
  const { pathname } = useLocation();
  return <NavigationMenu key={pathname} label={name + ", settings and tools"} current={pathname}
    links={accountLinks} onNavigate={onNavigate} trigger={
      <>
        <Avatar name={name} avatarURL={avatarURL} size={30} />
        <span className="nav-item-main">
          <span className="nav-item-name">{name}</span>
          <span className="nav-item-sub">Settings & tools</span>
        </span>
      </>
    } />;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { data, user, userName, userAvatar, demo, exitDemo, refresh, checking } = useLedger();
  useLedgerRates([...data.entries, ...(data.settlementRequests ?? [])], data.groups.map((group) => group.currency));
  const homeMoney = useHomeMoney();
  const loc = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!navOpen) return;
    const trigger = menuButton.current;
    sidebar.current?.querySelector<HTMLElement>("a")?.focus();
    const resize = () => { if (!matchMedia("(max-width: 860px)").matches) setNavOpen(false); };
    window.addEventListener("resize", resize);
    return () => { window.removeEventListener("resize", resize); trigger?.focus({ preventScroll: true }); };
  }, [navOpen]);
  const disputeCount = data.disputes?.filter(d => d.canResolve).length ?? 0;
  const invitationCount = data.invitationCount ?? 0;

  const activeGroups = data.groups.filter((g) => !g.archived);
  const trips = activeGroups.filter((g) => g.kind === "trip");
  const longTerm = activeGroups.filter((g) => g.kind !== "trip" && g.kind !== "friend");
  const archived = data.groups.filter((g) => g.archived);

  const renderGroupLink = (g: Group) => {
    const me = g.members.find((member) => member.userID === user);
    const amounts = me ? memberBalances(data.entries.filter((entry) => entry.groupID === g.id), me.id) : {};
    const net = homeMoney.total(amounts);
    const groupPath = "/g/" + g.id;
    const active = loc.pathname === groupPath || loc.pathname.startsWith(groupPath + "/");
    const dotClass = net.missing.length || net.amount === 0 ? "nav-dot" : net.amount > 0 ? "nav-dot pos" : "nav-dot neg";
    return (
      <Link
        key={g.id}
        to={groupPath}
        aria-current={active ? "page" : undefined}
        className={"nav-item" + (active ? " active" : "")}
        onClick={() => setNavOpen(false)}
      >
        <span className={dotClass} />
        <span className="nav-item-main">
          <span className="nav-item-name">{g.name}</span>
          <span className="nav-item-sub">
            {Object.values(amounts).some(Boolean)
              ? homeMoney.totalText(amounts, true)
              : "Settled"}
          </span>
        </span>
      </Link>
    );
  };

  return (
    <div className="app-shell">
      <a className="skip-main" inert={navOpen} href="#main-content">Skip to main content</a>
      {navOpen && <button type="button" className="sidebar-backdrop" tabIndex={-1} aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
      <aside id="app-navigation" ref={sidebar} aria-label="Workspace navigation"
        onKeyDown={e => { if (e.key === "Escape" && navOpen) setNavOpen(false); }} className={"sidebar" + (navOpen ? " open" : "")}>
        <div className="sidebar-head">
          <Link to="/" className="brand-link" onClick={() => setNavOpen(false)}>
            <SplitLogo />
            <span>Split</span>
          </Link>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              className="btn btn-ghost btn-icon"
              onClick={() => void refresh()}
              disabled={checking}
              title="Refresh ledger"
              aria-label="Refresh ledger"
            >
              ↻
            </button>
            <Link
              to="/new"
              className="btn btn-primary btn-icon"
              title="New trip or group"
              aria-label="New trip or group"
              onClick={() => setNavOpen(false)}
            >
              +
            </Link>
          </div>
        </div>

        {demo && (
          <div className="demo-banner">
            <span>Sample workspace</span>
            {exitDemo && <button onClick={exitDemo}>Sign in</button>}
          </div>
        )}

        <Link
          to="/"
          aria-current={loc.pathname === "/" ? "page" : undefined} className={"nav-item" + (loc.pathname === "/" ? " active" : "")}
          onClick={() => setNavOpen(false)}
        >
          <span>Home</span>
        </Link>
        <Link
          to="/invitations"
          aria-current={loc.pathname === "/invitations" ? "page" : undefined} className={"nav-item" + (loc.pathname === "/invitations" ? " active" : "")}
          onClick={() => setNavOpen(false)}
          aria-label={invitationCount ? `Invitations, ${invitationCount} pending` : "Invitations"}
        >
          <span className="nav-item-main">Invitations</span>
          {invitationCount > 0 && <span className="nav-badge">{invitationCount}</span>}
        </Link>
        <Link to="/disputes" aria-current={loc.pathname === "/disputes" ? "page" : undefined} className={"nav-item" + (loc.pathname === "/disputes" ? " active" : "")}
          onClick={() => setNavOpen(false)}>
          <span className="nav-item-main">Disputes</span>
          {disputeCount > 0 && <span className="nav-badge" aria-label={`${disputeCount} to resolve`}>{disputeCount}</span>}
        </Link>
        <Link
          to="/friends"
          aria-current={loc.pathname === "/friends" ? "page" : undefined} className={"nav-item" + (loc.pathname === "/friends" ? " active" : "")}
          onClick={() => setNavOpen(false)}
        >
          <span>Friends</span>
        </Link>

        {[
          { kind: "trip", title: "Trips", groups: trips },
          { kind: "home", title: "Long-term & Home", groups: longTerm },
        ].filter(({ groups }) => groups.length > 0).map(({ kind, title, groups }) => (
          <div className="nav-section" key={kind}>
            <div className="nav-section-title">
              <span>{title}</span>
              <Link to={`/new?kind=${kind}`} onClick={() => setNavOpen(false)} style={{ fontSize: 12 }}>+ New</Link>
            </div>
            {groups.map(renderGroupLink)}
          </div>
        ))}

        {archived.length > 0 && (
          <div className="nav-section">
            <div className="nav-section-title">
              <span>Archived</span>
            </div>
            {archived.map(renderGroupLink)}
          </div>
        )}

        <div className="sidebar-foot">
          <AccountMenu name={userName} avatarURL={userAvatar} onNavigate={() => setNavOpen(false)} />
        </div>
      </aside>

      <div className="workspace-col" inert={navOpen}>
        <header className="mobile-topbar">
          <button ref={menuButton} className="btn btn-sm" aria-expanded={navOpen} aria-controls="app-navigation" onClick={() => setNavOpen(true)}
            aria-label={invitationCount ? `Menu, ${invitationCount} pending invitations` : "Menu"}>
            ☰ Menu{invitationCount > 0 && <span className="nav-badge">{invitationCount}</span>}
          </button>
          <Link to="/" className="brand-link" style={{ fontSize: 15 }}>
            <SplitLogo size={22} />
            <span>Split</span>
          </Link>
          <Link to="/new" className="btn btn-primary btn-sm">
            + New
          </Link>
        </header>
        <main className="main-content" id="main-content" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}
