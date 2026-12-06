import {
  FileText,
  LayoutDashboard,
  Receipt,
  Repeat,
  Settings,
  Users,
} from 'lucide-react';

export const sections = [
  {
    path: '/',
    label: 'Overview',
    icon: LayoutDashboard,
    description:
      'Review billing activity and upcoming obligations in one place.',
  },
  {
    path: '/invoices',
    label: 'Invoices',
    icon: FileText,
    description: 'Draft, issue and track invoices for your customers.',
  },
  {
    path: '/receipts',
    label: 'Receipts',
    icon: Receipt,
    description: 'Review receipts for confirmed payments.',
  },
  {
    path: '/recurring',
    label: 'Recurring',
    icon: Repeat,
    description:
      'Manage recurring billing arrangements and their billing periods.',
  },
  {
    path: '/customers',
    label: 'Customers',
    icon: Users,
    description: 'Keep customer details and billing history together.',
  },
  {
    path: '/settings',
    label: 'Settings',
    icon: Settings,
  },
] as const;
