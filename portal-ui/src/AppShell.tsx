import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { cn } from './cn.js';
import {
  Header,
  SidebarBrand,
  SidebarSignOut,
  type AccountLink,
  type HeaderProps,
  type ShellAppearance,
} from './Header.js';
import { Sidebar, type SidebarProps } from './Sidebar.js';

export const APP_SIDEBAR_ID = 'app-sidebar';
export const APP_MENU_BUTTON_ID = 'app-menu-button';
export const MAIN_CONTENT_ID = 'main-content';

export interface AppShellProps<R extends string = string> {
  header: Omit<HeaderProps, 'menuButton'>;
  sidebar: Omit<SidebarProps<R>, 'id' | 'onNavigate'>;
  /** `brand` (default): navy top bar over a navy sidebar. `workspace`: see ShellAppearance. */
  appearance?: ShellAppearance;
  /** The signed-in person's profile and settings page (`workspace`: the top bar's account link). */
  account?: AccountLink;
  /** Accessible labels (already translated). */
  labels: { skipToContent: string; openMenu: string; closeMenu: string };
  children: ReactNode;
}

/**
 * Page frame ("Navy and azure"): the navy top bar with the role tag, the navy sidebar (240 px)
 * on the left and the content on bg. Header on top, sidebar on the left (a toggled drawer below the md breakpoint)
 * and the main content. Keyboard: a skip link to the content; the menu button is a real
 * <button> (Enter/Space) with aria-expanded and aria-controls; Escape closes the open menu and
 * returns focus to the button; choosing a link closes it. `appearance="workspace"` is the
 * full-height navy sidebar layout with a white top bar (no app name, no language switcher).
 */
export function AppShell<R extends string = string>({
  header,
  sidebar,
  labels,
  appearance = 'brand',
  account,
  children,
}: AppShellProps<R>) {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      document.getElementById(APP_MENU_BUTTON_ID)?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  if (appearance === 'workspace') {
    // A full-height navy sidebar (portal name on top, menu, Sign out at the foot) beside a
    // column with the slim white top bar and the content. Below md the sidebar is a drawer
    // under the top bar, as in `brand`.
    return (
      <div className="flex min-h-screen bg-bg text-body text-text">
        <a
          href={`#${MAIN_CONTENT_ID}`}
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:shadow focus:outline-none focus:ring-2 focus:ring-focus-ring"
        >
          {labels.skipToContent}
        </a>
        {menuOpen ? (
          <div
            aria-hidden="true"
            data-testid="app-menu-backdrop"
            className="fixed inset-0 top-header z-20 bg-text/40 md:hidden"
            onClick={closeMenu}
          />
        ) : null}
        <aside
          id={APP_SIDEBAR_ID}
          data-state={menuOpen ? 'open' : 'closed'}
          data-appearance="workspace"
          className={cn(
            'w-sidebar shrink-0 flex-col bg-brand',
            'fixed bottom-0 left-0 top-header z-30 md:sticky md:top-0 md:flex md:h-screen',
            menuOpen ? 'flex' : 'hidden',
          )}
        >
          <SidebarBrand roleTag={header.roleTag} />
          <Sidebar
            {...sidebar}
            className="min-h-0 flex-1 overflow-y-auto px-3 py-4"
            onNavigate={closeMenu}
          />
          <SidebarSignOut
            logoutLabel={header.logoutLabel}
            onLogout={header.onLogout}
            logoutPending={header.logoutPending}
          />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            {...header}
            appearance="workspace"
            menuButton={{
              id: APP_MENU_BUTTON_ID,
              expanded: menuOpen,
              controls: APP_SIDEBAR_ID,
              onToggle: () => setMenuOpen((open) => !open),
              label: menuOpen ? labels.closeMenu : labels.openMenu,
            }}
            {...(account ? { account } : {})}
            {...(sidebar.linkComponent ? { linkComponent: sidebar.linkComponent } : {})}
          />
          <main
            id={MAIN_CONTENT_ID}
            tabIndex={-1}
            className="min-w-0 flex-1 p-page focus:outline-none lg:px-10 lg:py-8"
          >
            {children}
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bg text-body text-text">
      <a
        href={`#${MAIN_CONTENT_ID}`}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:shadow focus:outline-none focus:ring-2 focus:ring-focus-ring"
      >
        {labels.skipToContent}
      </a>
      <Header
        {...header}
        menuButton={{
          id: APP_MENU_BUTTON_ID,
          expanded: menuOpen,
          controls: APP_SIDEBAR_ID,
          onToggle: () => setMenuOpen((open) => !open),
          label: menuOpen ? labels.closeMenu : labels.openMenu,
        }}
      />
      <div className="flex">
        {menuOpen ? (
          <div
            aria-hidden="true"
            data-testid="app-menu-backdrop"
            className="fixed inset-0 top-header z-20 bg-text/40 md:hidden"
            onClick={closeMenu}
          />
        ) : null}
        <aside
          id={APP_SIDEBAR_ID}
          data-state={menuOpen ? 'open' : 'closed'}
          className={cn(
            'w-sidebar shrink-0 bg-brand',
            'fixed bottom-0 left-0 top-header z-30 overflow-y-auto md:sticky md:block md:h-[calc(100vh-var(--spacing-header))]',
            menuOpen ? 'block' : 'hidden',
          )}
        >
          <Sidebar {...sidebar} onNavigate={closeMenu} />
        </aside>
        <main
          id={MAIN_CONTENT_ID}
          tabIndex={-1}
          className="min-w-0 flex-1 p-page focus:outline-none"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
