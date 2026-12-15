import type { ComponentType, ReactNode } from 'react';
import { cn } from './cn.js';
import type { SidebarLinkProps } from './Sidebar.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';

/**
 * How the frame looks: `brand` = the navy top bar over a navy sidebar (the default);
 * `workspace` = a full-height navy sidebar with the portal's name on top and the Sign out button at
 * the bottom, and a slim white top bar with the organisation and the account.
 */
export type ShellAppearance = 'brand' | 'workspace';

/** The signed-in person's own page (profile and settings); AppShell's `account`. */
export interface AccountLink {
  href: string;
  /** Accessible name of the link, already translated, e.g. "Profile and settings". */
  label: string;
}

export interface HeaderMenuButton {
  id: string;
  expanded: boolean;
  /** id of the element the button shows and hides */
  controls: string;
  onToggle: () => void;
  label: string;
}

/**
 * The portal's role tag next to the UniVault name: the ONLY visual difference between the
 * issuer portal ("Issuer portal", certificate icon) and the verifier portal ("Verifier portal",
 * shield-check icon). Both passed in: this package holds no text and no icon library.
 */
export interface RoleTag {
  label: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
}

export interface HeaderProps {
  /** "UniVault" */
  appName: string;
  roleTag: RoleTag;
  orgName: string;
  userName: string;
  roleLabel: string;
  logoutLabel: string;
  onLogout: () => void;
  logoutPending?: boolean;
  /** e.g. the portal's language switcher (must be styled for the navy bar; `brand` only) */
  languageSwitcher?: ReactNode;
  /** Mobile menu toggle (AppShell passes it) */
  menuButton?: HeaderMenuButton;
}

function MenuIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

/**
 * Up to two initials of a name ("Nimal Perera" → "NP"), for avatars; any script. Only words that
 * start with a letter count ("Serendib Trading Company (Demo)" → "SC", not "S(").
 */
export function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .map((word) => word.match(/^\p{L}/u)?.[0])
    .filter((letter): letter is string => letter !== undefined);
  if (letters.length === 0) return '';
  if (letters.length === 1) return letters[0]!.toUpperCase();
  return (letters[0]! + letters[letters.length - 1]!).toUpperCase();
}

/** A round initials avatar; decorative (the name is always shown next to it). */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="avatar"
      className={cn(
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-caption font-semibold',
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

export interface HeaderExtras {
  appearance?: ShellAppearance;
  /** `workspace`: the account link (name, role, initials) in the top bar. */
  account?: AccountLink;
  linkComponent?: ComponentType<SidebarLinkProps>;
}

function PlainLink({ href, children, ...props }: SidebarLinkProps) {
  return (
    <a href={href} {...props}>
      {children}
    </a>
  );
}

/** The top bar: navy (`brand`, the default) or the slim white `workspace` bar. */
export function Header({
  appearance = 'brand',
  account,
  linkComponent,
  ...props
}: HeaderProps & HeaderExtras) {
  if (appearance === 'workspace') {
    return (
      <WorkspaceHeader
        {...props}
        {...(account ? { account } : {})}
        {...(linkComponent ? { linkComponent } : {})}
      />
    );
  }
  return <BrandHeader {...props} />;
}

/**
 * `workspace` top bar on surface: the organisation's name on the left; on the right the account link
 * (name and role, then the initials in the corner; no hover fill). Sign out is at the foot of the
 * sidebar (SidebarSignOut). No app name
 * and no language switcher (that lives in the settings page).
 */
function WorkspaceHeader({
  orgName,
  userName,
  roleLabel,
  menuButton,
  account,
  linkComponent: Link = PlainLink,
}: HeaderProps & Omit<HeaderExtras, 'appearance'>) {
  // name and role, then the round initials in the very corner
  const who = (
    <>
      <span className="hidden min-w-0 flex-col items-end text-right sm:flex">
        <span className="truncate text-label text-text" data-testid="header-user">
          {userName}
        </span>
        <span className="text-caption text-text-muted">{roleLabel}</span>
      </span>
      <Avatar name={userName} className="bg-brand-soft text-brand" />
    </>
  );
  return (
    <header
      data-appearance="workspace"
      className="sticky top-0 z-20 flex h-header items-center gap-3 border-b border-border bg-surface px-4 text-text md:px-8"
    >
      {menuButton ? (
        <Button
          id={menuButton.id}
          variant="secondary"
          size="icon"
          className="md:hidden"
          aria-expanded={menuButton.expanded}
          aria-controls={menuButton.controls}
          aria-label={menuButton.label}
          onClick={menuButton.onToggle}
        >
          <MenuIcon />
        </Button>
      ) : null}
      <span
        className="min-w-0 truncate text-label font-semibold text-text md:text-h3"
        data-testid="header-org"
        title={orgName}
      >
        {orgName}
      </span>
      <div className="ml-auto flex items-center">
        {account ? (
          <Link
            href={account.href}
            aria-label={`${account.label}: ${userName}`}
            className="flex min-h-10 items-center gap-3 rounded-md py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {who}
          </Link>
        ) : (
          <div className="flex items-center gap-3">{who}</div>
        )}
      </div>
    </header>
  );
}

/**
 * The top of the `workspace` sidebar, as tall as the top bar: the portal's icon in an azure tile and
 * its name ("Issuer portal"). The organisation's name is in the top bar.
 */
export function SidebarBrand({ roleTag }: { roleTag: RoleTag }) {
  const TagIcon = roleTag.icon;
  return (
    <div className="flex h-header shrink-0 items-center gap-3 border-b border-brand-hover px-5">
      <span
        aria-hidden="true"
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-on-accent"
      >
        <TagIcon className="h-5 w-5" aria-hidden="true" />
      </span>
      <span data-testid="role-tag" className="truncate text-h3 text-on-brand">
        {roleTag.label}
      </span>
    </div>
  );
}

/** The foot of the `workspace` sidebar: only the Sign out button (full width, on-brand, no icon). */
export function SidebarSignOut({
  logoutLabel,
  onLogout,
  logoutPending = false,
}: {
  logoutLabel: string;
  onLogout: () => void;
  logoutPending?: boolean | undefined;
}) {
  return (
    <div className="border-t border-brand-hover p-3" data-testid="sidebar-foot">
      <Button variant="onBrand" className="w-full" onClick={onLogout} disabled={logoutPending}>
        {logoutLabel}
      </Button>
    </div>
  );
}

/**
 * The navy top bar: UniVault name + role tag (role-tag-bg pill, on-brand text, radius-pill),
 * organisation, user with their role, language switcher and logout (on-brand buttons). Focus
 * rings inside it use focus-ring-on-brand (azure on navy is below 3:1).
 */
function BrandHeader({
  appName,
  roleTag,
  orgName,
  userName,
  roleLabel,
  logoutLabel,
  onLogout,
  logoutPending = false,
  languageSwitcher,
  menuButton,
}: HeaderProps) {
  const TagIcon = roleTag.icon;
  return (
    <header
      data-appearance="brand"
      className="sticky top-0 z-40 flex h-header items-center gap-3 bg-brand px-4 text-on-brand"
    >
      {menuButton ? (
        <Button
          id={menuButton.id}
          variant="onBrand"
          size="icon"
          className="md:hidden"
          aria-expanded={menuButton.expanded}
          aria-controls={menuButton.controls}
          aria-label={menuButton.label}
          onClick={menuButton.onToggle}
        >
          <MenuIcon />
        </Button>
      ) : null}
      <div className="flex min-w-0 items-center gap-3">
        <span className="text-h3 text-on-brand">{appName}</span>
        <span
          data-testid="role-tag"
          className="inline-flex items-center gap-1.5 rounded-pill bg-role-tag-bg px-3 py-1 text-caption font-semibold text-on-brand"
        >
          <TagIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          {roleTag.label}
        </span>
        <span
          className="hidden truncate text-body-sm text-on-brand-muted sm:inline"
          data-testid="header-org"
        >
          {orgName}
        </span>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {languageSwitcher}
        <div className="hidden flex-col items-end sm:flex">
          <span className="text-label text-on-brand" data-testid="header-user">
            {userName}
          </span>
          <Badge variant="onBrand">{roleLabel}</Badge>
        </div>
        <Button variant="onBrand" size="sm" onClick={onLogout} disabled={logoutPending}>
          {logoutLabel}
        </Button>
      </div>
    </header>
  );
}
