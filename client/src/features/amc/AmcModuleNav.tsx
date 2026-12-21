import { NavLink } from 'react-router-dom';
import {
  CalendarCheck2,
  ClipboardCheck,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { currentUserQuery } from '@/api/auth';
import { cn } from '@/lib/utils';

type AmcNavKey = 'contracts' | 'visits' | 'tickets' | 'templates';

export function AmcModuleNav({ active }: { active: AmcNavKey }) {
  const userQuery = useQuery(currentUserQuery);
  const perms = userQuery.data?.permissions ?? [];
  const hasAll = perms.includes('system.access.all');

  const items: Array<{
    key: AmcNavKey;
    to: string;
    label: string;
    icon: typeof ShieldCheck;
    visible: boolean;
  }> = [
    {
      key: 'contracts',
      to: '/amc/contracts',
      label: 'AMC Contracts',
      icon: ShieldCheck,
      visible: hasAll || perms.includes('amc.contract.read'),
    },
    {
      key: 'visits',
      to: '/amc/visits',
      label: 'PM Visits',
      icon: CalendarCheck2,
      visible: hasAll || perms.includes('amc.visit.read'),
    },
    {
      key: 'tickets',
      to: '/amc/tickets',
      label: 'Breakdown Tickets',
      icon: Wrench,
      visible: hasAll || perms.includes('amc.ticket.read'),
    },
    {
      key: 'templates',
      to: '/amc/templates',
      label: 'Checking Templates',
      icon: ClipboardCheck,
      visible: hasAll || perms.includes('amc.contract.read'),
    },
  ];

  const visibleItems = items.filter((item) => item.visible);

  return (
    <nav
      aria-label="AMC Module Sections"
      className="flex items-center gap-1 overflow-x-auto rounded-xl border bg-muted/25 p-1"
    >
      {visibleItems.map((item) => {
        const Icon = item.icon;
        const isCurrent = item.key === active;
        return (
          <NavLink
            key={item.key}
            to={item.to}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
              isCurrent
                ? 'bg-background text-foreground shadow-xs ring-1 ring-border'
                : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
            )}
          >
            <Icon className={cn('size-3.5', isCurrent && 'text-primary')} />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
