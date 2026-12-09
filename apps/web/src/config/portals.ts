import { Calculator, Crown, type LucideIcon, Package, ShieldCheck, Store, Truck, UserRound } from 'lucide-react'

export interface PortalTheme {
  code: string
  slug: string
  label: string
  icon: LucideIcon
  tagline: string
  /** Shown on the public sign-in portal list. */
  showOnSignIn: boolean
  /** Hero + icon-chip classes. Every portal uses the themed brand scale so all sign-in screens match the chosen accent. */
  gradient: string
  chip: string
  highlights: string[]
}

/** Public sign-in portals (order shown on /login). */
export const SIGN_IN_PORTAL_CODES = ['super_admin', 'admin', 'stock_manager', 'accountant', 'cashier'] as const

export const PORTAL_THEMES: PortalTheme[] = [
  {
    code: 'super_admin',
    slug: 'super-admin',
    label: 'Super Admin',
    icon: Crown,
    tagline: 'Company-wide command centre',
    showOnSignIn: true,
    gradient: 'from-wine-950 via-wine-900 to-[#161616]',
    chip: 'from-wine-300 to-wine-600 text-wine-950',
    highlights: ['Consolidated view of every branch', 'Users, roles and permissions', 'Full financial oversight'],
  },
  {
    code: 'admin',
    slug: 'admin',
    label: 'Admin',
    icon: ShieldCheck,
    tagline: 'Company administration',
    showOnSignIn: true,
    gradient: 'from-wine-950 via-wine-900 to-[#161616]',
    chip: 'from-wine-300 to-wine-600 text-wine-950',
    highlights: ['Manage branches and staff', 'Configure company settings', 'Audit activity across branches'],
  },
  {
    code: 'stock_manager',
    slug: 'stock-manager',
    label: 'Stock',
    icon: Package,
    tagline: 'Inventory and procurement',
    showOnSignIn: true,
    gradient: 'from-wine-950 via-wine-900 to-[#161616]',
    chip: 'from-wine-300 to-wine-600 text-wine-950',
    highlights: ['Live stock across branches', 'Purchase orders and suppliers', 'Low-stock alerts'],
  },
  {
    code: 'accountant',
    slug: 'accountant',
    label: 'Finance',
    icon: Calculator,
    tagline: 'Finance, payments and reconciliation',
    showOnSignIn: true,
    gradient: 'from-wine-950 via-wine-900 to-[#161616]',
    chip: 'from-wine-300 to-wine-600 text-wine-950',
    highlights: ['Payments, cheques and receipts', 'Expense approvals', 'Profit & loss reporting'],
  },
  {
    code: 'cashier',
    slug: 'cashier',
    label: 'Sales',
    icon: UserRound,
    tagline: 'Fast, accurate counter sales',
    showOnSignIn: true,
    gradient: 'from-wine-950 via-wine-900 to-[#161616]',
    chip: 'from-wine-300 to-wine-600 text-wine-950',
    highlights: ['Quick billing', 'Customer lookup', 'Daily sales summary'],
  },
  // Kept for direct login URLs / existing accounts — not listed on /login
  {
    code: 'branch_manager',
    slug: 'branch-manager',
    label: 'Branch Manager',
    icon: Store,
    tagline: 'Run your branch with confidence',
    showOnSignIn: false,
    gradient: 'from-wine-950 via-wine-900 to-[#161616]',
    chip: 'from-wine-300 to-wine-600 text-wine-950',
    highlights: ['Branch sales and stock at a glance', 'Team attendance and performance', 'Expenses and purchases'],
  },
  {
    code: 'driver',
    slug: 'driver',
    label: 'Driver',
    icon: Truck,
    tagline: 'Deliveries and trip updates',
    showOnSignIn: false,
    gradient: 'from-wine-950 via-wine-900 to-[#161616]',
    chip: 'from-wine-300 to-wine-600 text-wine-950',
    highlights: ['Assigned vehicle', 'Trip status updates', 'Attendance'],
  },
]

export const SIGN_IN_PORTALS = PORTAL_THEMES.filter((portal) => portal.showOnSignIn)

export const portalBySlug = (slug: string) => PORTAL_THEMES.find((portal) => portal.slug === slug)
export const portalByCode = (code: string) => PORTAL_THEMES.find((portal) => portal.code === code)
