'use client';

import { usePathname } from 'next/navigation';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { TopBar } from './TopBar';
import styles from './shell.module.css';

interface ShellProps {
  sidebar: ReactNode;
  user: { name: string; role: string; avatar?: string };
  /** The account menu's content (it holds the sign-out button). */
  menu: ReactNode;
  children: ReactNode;
}

/** Makes a whole table row open its record: a click on plain cell space follows the row's first admin link. */
function openRow(event: MouseEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (target.closest('a, button, input, select, textarea, label, summary') || window.getSelection()?.toString()) return;
  const cell = target.closest('tbody td');
  // A cell with its own controls (a checkbox, row buttons) is left alone, so a near miss doesn't leave the page.
  if (!cell || cell.querySelector('input, button, select, textarea')) return;
  const link = cell.closest('tr')?.querySelector<HTMLAnchorElement>('td a[href^="/admin/"]');
  if (!link) return;
  if (event.metaKey || event.ctrlKey) window.open(link.href, '_blank', 'noopener');
  else link.click();
}

/** Sidebar, top bar and page. On phones the sidebar slides in from the left and closes when you pick a page. */
export function Shell({ sidebar, user, menu, children }: ShellProps) {
  const pathname = usePathname();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === pathname;
  return (
    <div className={styles.shell}>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>
      <aside className={styles.sidebar} data-open={open || undefined}>
        {sidebar}
      </aside>
      {open && <button type="button" className={styles.scrim} aria-label="Close menu" onClick={() => setOpenFor(null)} />}
      <div className={styles.main}>
        <TopBar {...user} menu={menu} onMenu={() => setOpenFor(pathname)} />
        <main id="main" tabIndex={-1} className={styles.content} onClick={openRow}>
          {children}
        </main>
      </div>
    </div>
  );
}
