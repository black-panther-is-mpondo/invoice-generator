import { Link } from 'react-router';

import { sections } from '@/app/sections';
import { Tooltip, TooltipProvider } from '@/components/ui/Tooltip';

export type SectionPath = (typeof sections)[number]['path'];

export function PrimaryNavigation({
  currentPath,
  collapsed = false,
  onNavigate,
}: {
  currentPath: SectionPath | undefined;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <TooltipProvider delayDuration={250}>
      <nav aria-label="Primary" className="px-3 py-4">
        <ul className="space-y-1">
          {sections.map(({ path, label, icon: Icon }) => {
            const link = (
              <Link
                to={path}
                aria-current={path === currentPath ? 'page' : undefined}
                className={`primary-nav-link ${collapsed ? 'justify-center' : 'px-3'}`}
                onClick={onNavigate}
              >
                <Icon aria-hidden="true" className="size-[18px] shrink-0" />
                <span className={collapsed ? 'sr-only' : undefined}>
                  {label}
                </span>
              </Link>
            );

            return (
              <li key={path}>
                {collapsed ? <Tooltip label={label}>{link}</Tooltip> : link}
              </li>
            );
          })}
        </ul>
      </nav>
    </TooltipProvider>
  );
}
