/**
 * Render tests for the shared layout: active item, role filtering, the keyboard-accessible
 * mobile menu toggle and ARIA attributes. Labels are test strings: the package holds no text.
 */
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  AppShell,
  cn,
  ComingSoon,
  ErrorBoundary,
  ErrorFallback,
  FullPageSpinner,
  initialsOf,
  isSidebarItemActive,
  PageHeader,
  Sidebar,
  sidebarBadgeText,
  visibleSidebarItems,
  type SidebarItem,
  type ShellAppearance,
  type SidebarLinkProps,
} from '../src/index.js';

type Role = 'admin' | 'officer';
function Icon(props: { className?: string }) {
  return <svg data-testid="icon" {...props} />;
}
const ITEMS: SidebarItem<Role>[] = [
  { id: 'home', href: '/', label: 'Home', icon: Icon },
  { id: 'people', href: '/people', label: 'People', roles: ['admin', 'officer'] },
  { id: 'keys', href: '/keys', label: 'Keys', roles: ['admin'] },
];

function shell(
  role: Role = 'admin',
  activePath = '/people',
  onLogout = vi.fn(),
  appearance?: ShellAppearance,
) {
  return render(
    <AppShell
      {...(appearance ? { appearance } : {})}
      {...(appearance === 'workspace'
        ? { account: { href: '/me', label: 'Profile and settings' } }
        : {})}
      header={{
        appName: 'App',
        roleTag: { label: 'Example portal', icon: Icon },
        orgName: 'Org One',
        userName: 'Ada Admin',
        roleLabel: 'Administrator',
        logoutLabel: 'Sign out',
        onLogout,
        languageSwitcher: <span data-testid="lang-slot">EN</span>,
      }}
      sidebar={{ items: ITEMS, currentRole: role, activePath, label: 'Main navigation' }}
      labels={{ skipToContent: 'Skip to content', openMenu: 'Open menu', closeMenu: 'Close menu' }}
    >
      <p>Page body</p>
    </AppShell>,
  );
}

describe('Sidebar', () => {
  it('a badge: a neutral count pill, its label for screen readers; none for 0 or no badge', () => {
    render(
      <Sidebar
        items={[
          { id: 'flags', href: '/flags', label: 'Flags', badge: { count: 3, label: '3 new' } },
          { id: 'zero', href: '/zero', label: 'Zero', badge: { count: 0, label: '0 new' } },
          { id: 'plain', href: '/plain', label: 'Plain' },
        ]}
        activePath="/"
        label="Nav"
      />,
    );
    const link = screen.getByRole('link', { name: 'Flags 3 new' });
    const pill = link.querySelector('[data-sidebar-badge="flags"]')!;
    expect(pill).toHaveAttribute('aria-hidden', 'true');
    expect(pill).toHaveTextContent('3');
    expect(pill.className).toContain('bg-role-tag-bg');
    expect(pill.className).not.toMatch(/status-/);
    expect(document.querySelector('[data-sidebar-badge="zero"]')).toBeNull();
    expect(document.querySelector('[data-sidebar-badge="plain"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'Zero' })).toBeInTheDocument();
  });

  it('sidebarBadgeText(): the count, or 99+', () => {
    expect([1, 99, 100, 2500].map(sidebarBadgeText)).toEqual(['1', '99', '99+', '99+']);
  });

  it('marks only the active item with aria-current="page"', () => {
    render(<Sidebar items={ITEMS} currentRole="admin" activePath="/people/42" label="Nav" />);
    const nav = screen.getByRole('navigation', { name: 'Nav' });
    expect(within(nav).getByRole('link', { name: 'People' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
    expect(within(nav).getByRole('link', { name: 'Keys' })).not.toHaveAttribute('aria-current');
  });

  it('styles the active item brand-hover with an on-brand label and 3px on-brand bar (not azure)', () => {
    render(
      <Sidebar
        items={ITEMS}
        currentRole="admin"
        activePath="/people"
        label="Nav"
        sectionLabel="Section"
      />,
    );
    const active = screen.getByRole('link', { name: 'People' });
    for (const cls of ['bg-brand-hover', 'text-on-brand', 'border-l-[3px]', 'border-on-brand']) {
      expect(active.className).toContain(cls);
    }
    expect(active.className).not.toMatch(/\bbg-accent\b|text-accent/);
    const other = screen.getByRole('link', { name: 'Home' });
    expect(other.className).toContain('border-transparent');
    expect(other.className).toContain('hover:bg-brand-hover');
    // focus inside navy uses the on-brand ring (azure on navy is below 3:1)
    expect(active.className).toContain('focus-visible:ring-focus-ring-on-brand');
    expect(screen.getByText('Section').className).toContain('text-on-brand-muted');
  });

  it('filters items by role: an officer does not see admin items', () => {
    render(<Sidebar items={ITEMS} currentRole="officer" activePath="/" label="Nav" />);
    expect(screen.getByRole('link', { name: 'People' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Keys' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows only unrestricted items without a role', () => {
    expect(visibleSidebarItems(ITEMS, undefined).map((i) => i.id)).toEqual(['home']);
    expect(visibleSidebarItems(ITEMS, 'admin').map((i) => i.id)).toEqual([
      'home',
      'people',
      'keys',
    ]);
  });

  it('treats "/" as active only on "/" and other items on their sub-paths', () => {
    expect(isSidebarItemActive('/', '/')).toBe(true);
    expect(isSidebarItemActive('/', '/people')).toBe(false);
    expect(isSidebarItemActive('/people', '/people/1')).toBe(true);
    expect(isSidebarItemActive('/people', '/peoplex')).toBe(false);
  });

  it('uses the given link component and hides icons from assistive technology', async () => {
    const onNavigate = vi.fn();
    function TestLink({ href, children, ...props }: SidebarLinkProps) {
      return (
        <a
          data-router-link={href}
          href={href}
          {...props}
          onClick={(e) => (e.preventDefault(), props.onClick?.())}
        >
          {children}
        </a>
      );
    }
    render(
      <Sidebar
        items={ITEMS}
        currentRole="admin"
        activePath="/"
        label="Nav"
        linkComponent={TestLink}
        onNavigate={onNavigate}
      />,
    );
    const home = screen.getByRole('link', { name: 'Home' });
    expect(home).toHaveAttribute('data-router-link', '/');
    expect(screen.getByTestId('icon')).toHaveAttribute('aria-hidden', 'true');
    await userEvent.click(home);
    expect(onNavigate).toHaveBeenCalledOnce();
  });
});

describe('AppShell', () => {
  it('renders the header (org, user, role badge, language slot) and the content landmark', () => {
    shell();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByTestId('header-org')).toHaveTextContent('Org One');
    expect(screen.getByTestId('header-user')).toHaveTextContent('Ada Admin');
    expect(screen.getByText('Administrator')).toBeInTheDocument();
    expect(screen.getByTestId('lang-slot')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent('Page body');
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
  });

  it('has a skip link to the main content', () => {
    shell();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', `#${screen.getByRole('main').id}`);
  });

  it('calls onLogout from the logout button', async () => {
    const onLogout = vi.fn();
    shell('admin', '/', onLogout);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it('toggles the mobile menu with the keyboard, with aria-expanded and aria-controls', async () => {
    const user = userEvent.setup();
    shell();
    const toggle = screen.getByRole('button', { name: 'Open menu' });
    const sidebar = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(sidebar).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(sidebar).toHaveAttribute('data-state', 'closed');

    // Reach it by keyboard: skip link first, then the menu button
    await user.tab();
    await user.tab();
    expect(toggle).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Close menu');
    expect(sidebar).toHaveAttribute('data-state', 'open');

    // Escape closes it and returns focus to the toggle
    await user.tab();
    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();

    await user.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('closes the mobile menu when a link is chosen or the backdrop is clicked', async () => {
    const user = userEvent.setup();
    shell();
    const toggle = screen.getByRole('button', { name: 'Open menu' });
    await user.click(toggle);
    await user.click(screen.getByTestId('app-menu-backdrop'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    const link = screen.getByRole('link', { name: 'Home' });
    link.addEventListener('click', (e) => e.preventDefault());
    await user.click(link);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('page building blocks', () => {
  it('PageHeader renders one h1, the description and actions', () => {
    render(<PageHeader title="Holders" description="All holders" actions={<button>New</button>} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Holders' })).toBeInTheDocument();
    expect(screen.getByText('All holders')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
  });

  it('ComingSoon shows the title, badge and description', () => {
    render(<ComingSoon title="Staff" description="Arrives in Sprint 4" badge="Coming soon" />);
    expect(screen.getByRole('heading', { name: 'Staff' })).toBeInTheDocument();
    expect(screen.getByText('Coming soon')).toBeInTheDocument();
    expect(screen.getByText('Arrives in Sprint 4')).toBeInTheDocument();
  });

  it('FullPageSpinner is a polite status with its label', () => {
    render(<FullPageSpinner label="Loading…" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
  });

  it('ErrorFallback is an alert with an optional reference and retry', async () => {
    const onRetry = vi.fn();
    render(
      <ErrorFallback
        title="Oops"
        message="Try again"
        reference="Ref: abc"
        retryLabel="Retry"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Ref: abc');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('ErrorBoundary shows the fallback for a render error and can reset', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onError = vi.fn();
    function Bomb({ explode }: { explode: boolean }): ReactNode {
      if (explode) throw new Error('boom');
      return <p>Recovered</p>;
    }
    function Harness() {
      const [explode, setExplode] = useState(true);
      return (
        <ErrorBoundary
          onError={onError}
          fallback={(_error, reset) => (
            <button
              onClick={() => {
                setExplode(false);
                reset();
              }}
            >
              Reset
            </button>
          )}
        >
          <Bomb explode={explode} />
        </ErrorBoundary>
      );
    }
    render(<Harness />);
    expect(onError).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByText('Recovered')).toBeInTheDocument();
    consoleError.mockRestore();
  });
});

describe('workspace appearance', () => {
  it('defaults to the navy brand frame with the app name', () => {
    shell();
    expect(screen.getByRole('banner')).toHaveAttribute('data-appearance', 'brand');
    expect(screen.getByRole('banner').className).toContain('bg-brand');
    expect(screen.getByText('App')).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-foot')).not.toBeInTheDocument();
  });

  it('navy sidebar: the portal name on top (not the organisation), only Sign out at the foot', () => {
    shell('admin', '/people', vi.fn(), 'workspace');
    const sidebar = document.getElementById('app-sidebar')!;
    expect(sidebar).toHaveAttribute('data-appearance', 'workspace');
    expect(sidebar.className).toContain('bg-brand');
    const tag = within(sidebar).getByTestId('role-tag');
    expect(tag).toHaveTextContent('Example portal');
    expect(within(sidebar).queryByText('Org One')).toBeNull();
    expect(within(sidebar).getAllByTestId('icon').length).toBeGreaterThan(0);
    expect(tag.className).not.toMatch(/status-/);
    // the active item keeps the brand styles
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getByRole('link', { name: 'People' }).className).toContain('bg-brand-hover');
    const foot = within(sidebar).getByTestId('sidebar-foot');
    expect(within(sidebar).queryByRole('link', { name: /Profile and settings/ })).toBeNull();
    expect(within(sidebar).queryByTestId('avatar')).toBeNull();
    expect(within(sidebar).queryByText('Ada Admin')).toBeNull();
    expect(foot.children).toHaveLength(1);
  });

  it('white top bar: the organisation on the left, the account on the right, no Sign out', () => {
    shell('admin', '/people', vi.fn(), 'workspace');
    const banner = screen.getByRole('banner');
    expect(banner).toHaveAttribute('data-appearance', 'workspace');
    expect(banner.className).toContain('bg-surface');
    expect(banner.className).not.toMatch(/\bbg-brand\b/);
    expect(screen.queryByText('App')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lang-slot')).not.toBeInTheDocument();
    const account = within(banner).getByRole('link', { name: 'Profile and settings: Ada Admin' });
    expect(account).toHaveAttribute('href', '/me');
    expect(account.className).not.toMatch(/hover:/); // no hover fill
    // name and role first, the round initials last: in the very corner
    expect(account.lastElementChild).toBe(within(account).getByTestId('avatar'));
    expect(within(account).getByTestId('avatar')).toHaveTextContent('AA');
    expect(within(account).getByText('Administrator')).toBeInTheDocument();
    expect(within(banner).getByTestId('header-org')).toHaveTextContent('Org One');
    expect(within(banner).queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('Sign out sits at the foot of the sidebar: on-brand, the word only', async () => {
    const onLogout = vi.fn();
    shell('admin', '/people', onLogout, 'workspace');
    const foot = screen.getByTestId('sidebar-foot');
    const signOut = within(foot).getByRole('button', { name: 'Sign out' });
    expect(signOut).toHaveAttribute('data-variant', 'onBrand');
    expect(signOut.querySelector('svg')).toBeNull();
    await userEvent.setup().click(signOut);
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it('the mobile menu still toggles, and choosing a menu item closes it', async () => {
    const user = userEvent.setup();
    shell('admin', '/people', vi.fn(), 'workspace');
    const button = screen.getByRole('button', { name: 'Open menu' });
    await user.click(button);
    const sidebar = document.getElementById('app-sidebar')!;
    expect(sidebar).toHaveAttribute('data-state', 'open');
    await user.click(within(sidebar).getByRole('link', { name: 'People' }));
    expect(sidebar).toHaveAttribute('data-state', 'closed');
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    await user.keyboard('{Escape}');
    expect(sidebar).toHaveAttribute('data-state', 'closed');
    expect(screen.getByRole('button', { name: 'Open menu' })).toHaveFocus();
  });

  it('without an account link the account is shown, not linked', () => {
    render(
      <AppShell
        appearance="workspace"
        header={{
          appName: 'App',
          roleTag: { label: 'Example portal', icon: Icon },
          orgName: 'Org One',
          userName: 'Ada Admin',
          roleLabel: 'Administrator',
          logoutLabel: 'Sign out',
          onLogout: vi.fn(),
        }}
        sidebar={{ items: ITEMS, currentRole: 'admin', activePath: '/', label: 'Main navigation' }}
        labels={{ skipToContent: 'Skip', openMenu: 'Open menu', closeMenu: 'Close menu' }}
      >
        <p>Body</p>
      </AppShell>,
    );
    expect(screen.queryByRole('link', { name: /Ada Admin/ })).toBeNull();
    expect(screen.getAllByText('Ada Admin')).toHaveLength(1);
  });

  it('initialsOf(): up to two initials, any script', () => {
    expect(initialsOf('Ada Admin')).toBe('AA');
    expect(initialsOf('  nimal  de silva ')).toBe('NS');
    expect(initialsOf('Kamala')).toBe('K');
    expect(initialsOf('')).toBe('');
    expect(initialsOf('නිමල් පෙරේරා')).toBe('නප');
    expect(initialsOf('Serendib Trading Company (Demo)')).toBe('SC');
    expect(initialsOf('Bank (2) of Ceylon')).toBe('BC');
    expect(initialsOf('— 42 —')).toBe('');
  });
});

describe('cn()', () => {
  it('keeps a type step next to a text colour; later type steps still win', () => {
    expect(cn('text-label', 'text-brand')).toBe('text-label text-brand');
    expect(cn('text-text', 'text-display')).toBe('text-text text-display');
    expect(cn('text-h1', 'text-h2')).toBe('text-h2');
    expect(cn('text-text', 'text-brand')).toBe('text-brand');
  });
});

describe('PageHeader eyebrow', () => {
  it('shows a line above the h1 that is not part of the heading', () => {
    render(<PageHeader title="Org" eyebrow="Welcome back, Ada" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Org');
    expect(screen.getByTestId('page-eyebrow')).toHaveTextContent('Welcome back, Ada');
  });
});
