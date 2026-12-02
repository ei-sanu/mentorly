'use client';

import { useEffect, useState } from 'react';
import { Bell, Menu, Search } from 'lucide-react';
import { useUser, useAuth } from '@/lib/mock-auth';
import { Button } from '@/components/ui/button';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { useRouter } from 'next/navigation';
import { notificationService } from '@/services/api';
import { openCommandPalette } from '@/lib/command-search';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// (Item 4, 2026-11-20) The bell used to be a dead button with a hardcoded
// dot that showed even with zero unread. It now shows the real unread count
// (hidden at zero) and opens the role's notifications page. Students and
// mentors have a notifications page as of this item, so every role has
// somewhere to land. Count refreshes on mount and whenever the window
// regains focus; there is no notification socket event to subscribe to.
const NOTIFICATIONS_HREF: Record<string, string> = {
  STUDENT: '/app/student/notifications',
  MENTOR: '/app/mentor/notifications',
  ADMIN: '/app/admin/notifications',
  ALUMNI_OFFICER: '/app/alumni-officer/notifications',
  PLACEMENT_OFFICER: '/app/placement-officer/notifications',
};

export function Header({ onMenuClick }: { onMenuClick?: () => void }) {
  const { user } = useUser();
  const { signOut } = useAuth();
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);

  const notificationsHref = user ? NOTIFICATIONS_HREF[user.role] : undefined;

  useEffect(() => {
    if (!notificationsHref) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const list = await notificationService.getNotifications();
        if (!cancelled) setUnreadCount((list || []).filter((n) => !n.read).length);
      } catch {
        // The bell stays quiet on failure; the notifications page itself
        // surfaces the load error.
      }
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refresh);
    };
  }, [notificationsHref]);

  if (!user) return null;

  const showRoleSwitcher = user.email === 'someshranjanbiswal13678@gmail.com';

  const handleRoleChange = (newRole: string) => {
    localStorage.setItem('active_role', newRole);
    window.location.reload();
  };

  return (
    // Floating header (2026-12-02): the full-width glass bar is gone.
    // The header is a transparent overlay pinned to the top of the
    // content column — pointer-events pass through everywhere except
    // on the controls themselves — and each control floats on its own
    // as a thick-glass pill/circle (role switcher, bell, avatar, and
    // the mobile menu button on the left). The page content scrolls
    // in <main> below; AppLayout gives <main> extra top padding so
    // nothing starts hidden underneath the floating cluster.
    <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-2 px-4 pt-4 lg:px-6 lg:pt-5">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open navigation"
        className="glass-thick pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:text-neutral-900 lg:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Role pill, bell and avatar: one floating row, all the same 40px
        height so nothing sits higher or lower than its neighbours. */}
      <div className="ml-auto flex items-center gap-2.5">
        {/* Spotlight search trigger (2026-12-02): same floating
          glass as the bell and avatar; opens the command palette
          (Cmd+K / Ctrl+K works too, from anywhere). */}
        <button
          type="button"
          onClick={openCommandPalette}
          aria-label="Search Mentorly (Command K)"
          className="glass-thick pointer-events-auto flex h-10 shrink-0 items-center gap-2 rounded-full px-3.5 text-neutral-600 hover:text-neutral-900"
        >
          <Search className="h-4 w-4" />
          <span className="hidden text-xs font-medium sm:inline">Search</span>
          <kbd className="hidden rounded-md border border-neutral-900/10 bg-white/50 px-1.5 py-0.5 text-[10px] font-medium text-neutral-400 sm:inline">⌘K</kbd>
        </button>
        {showRoleSwitcher && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="glass-thick pointer-events-auto flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-neutral-900">
                <span className="text-xs font-semibold">Active Role: {user.role.replace('_', ' ')}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-48" align="end">
              <DropdownMenuLabel className="text-xs text-neutral-400">Switch Active Role</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => handleRoleChange('ADMIN')} className={user.role === 'ADMIN' ? 'font-bold text-neutral-900' : ''}>
                Admin
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleRoleChange('ALUMNI_OFFICER')} className={user.role === 'ALUMNI_OFFICER' ? 'font-bold text-neutral-900' : ''}>
                Alumni Officer
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleRoleChange('PLACEMENT_OFFICER')} className={user.role === 'PLACEMENT_OFFICER' ? 'font-bold text-neutral-900' : ''}>
                Placement Officer
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {notificationsHref && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push(notificationsHref)}
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            className="glass-thick pointer-events-auto relative h-10 w-10 shrink-0 rounded-full text-neutral-600 hover:text-neutral-900"
          >
            <Bell className="h-5 w-5" />
            {unreadCount > 0 && (
              <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-neutral-900 px-1 text-[10px] font-semibold leading-none text-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </Button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="glass-thick pointer-events-auto relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full p-0" aria-label="Account menu">
              {/* Initials only — no profile photo anywhere (see InitialsAvatar). */}
              <InitialsAvatar
                firstName={user.firstName}
                lastName={user.lastName}
                email={user.email}
                className="h-8 w-8 text-xs"
              />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-72 p-2" align="end" forceMount>
            <DropdownMenuLabel className="px-2 py-2 font-normal">
              <div className="flex items-center gap-3">
                <InitialsAvatar
                  firstName={user.firstName}
                  lastName={user.lastName}
                  email={user.email}
                  className="h-10 w-10 text-sm"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium leading-snug text-neutral-900">{user.firstName} {user.lastName}</p>
                  {/* break-all so a long address wraps instead of being cut
                    off mid-domain; the wider menu fits it on one line. */}
                  <p className="mt-0.5 break-all text-xs leading-snug text-neutral-500">
                    {user.email}
                  </p>
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {/* Profile exists only for student and mentor — admin,
              alumni-officer and placement-officer have no /profile route
              (see App.tsx), so showing it for them 404'd. Those roles
              still have Settings below. */}
            {(user.role === 'STUDENT' || user.role === 'MENTOR') && (
              <DropdownMenuItem onClick={() => router.push(`/app/${user.role.toLowerCase().replace('_', '-')}/profile`)}>
                Profile
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => router.push(`/app/${user.role.toLowerCase().replace('_', '-')}/settings`)}>
              Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => {
              signOut();
              router.push('/');
            }}>
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
