import {
  Warehouse,
  BadgeIndianRupee,
  Bell,
  Boxes,
  Building2,
  CalendarCheck,
  ChartColumn,
  ClipboardList,
  Factory,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  type LucideIcon,
  MapPin,
  PackageCheck,
  PackagePlus,
  Receipt,
  Scale,
  Settings,
  Sheet,
  ShieldCheck,
  ShoppingCart,
  Tags,
  Target,
  Trophy,
  Truck,
  UserRound,
  Users,
  Wallet,
  WalletCards,
  Wine,
} from 'lucide-react'

export interface NavItem {
  key: string
  label: string
  path: string
  icon: LucideIcon
  /** Permission needed to see the item; `null` = every signed-in user. */
  permission: string | null
  /** Module implemented and reachable. Others show a "planned" screen. */
  ready?: boolean
  /** Database tables backing the module, shown on planned screens. */
  tables?: string[]
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

export const NAVIGATION: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { key: 'dashboard', label: 'Dashboard', path: '/', icon: LayoutDashboard, permission: 'dashboard.view', ready: true },
      { key: 'branches', label: 'Branch Management', path: '/branches', icon: Building2, permission: 'branches.view', ready: true },
    ],
  },
  {
    label: 'Operations',
    items: [
      { key: 'sales', label: 'Sales', path: '/sales', icon: ShoppingCart, permission: 'sales.view', ready: true },
      { key: 'government', label: 'Government', path: '/government', icon: Building2, permission: 'government.view', ready: true },
      { key: 'depot-wise-outlet', label: 'Depot Wise Outlet', path: '/depot-wise-outlet', icon: MapPin, permission: 'depot_outlet.view', ready: true },
      { key: 'depot-supply', label: 'Depot Supply', path: '/depot-supply', icon: Truck, permission: 'depot_supply.view', ready: true },
      { key: 'sales-targets', label: 'Sales Targets', path: '/sales-targets', icon: Target, permission: 'sales_targets.view', ready: true },
      { key: 'units', label: 'Units', path: '/units', icon: Factory, permission: 'units.view', ready: true },
      { key: 'batches', label: 'Bottling Batches', path: '/batches', icon: PackageCheck, permission: 'batches.view', ready: true },
      { key: 'products', label: 'Product Management', path: '/products', icon: Wine, permission: 'products.view', ready: true },
      { key: 'categories', label: 'Categories', path: '/categories', icon: Tags, permission: 'categories.view', ready: true },
      { key: 'inventory', label: 'Stock Management', path: '/inventory', icon: Boxes, permission: 'inventory.view', ready: true },
      { key: 'stocks', label: 'Packaging & Raw Stocks', path: '/stocks', icon: Warehouse, permission: 'stocks.view', ready: true },
      { key: 'purchases', label: 'Purchases', path: '/purchases', icon: PackagePlus, permission: 'purchases.view', ready: true },
      { key: 'suppliers', label: 'Suppliers', path: '/suppliers', icon: Truck, permission: 'suppliers.view', ready: true },
    ],
  },
  {
    label: 'Finance',
    items: [
      { key: 'finance', label: 'Finance', path: '/finance', icon: BadgeIndianRupee, permission: 'finance.view', ready: true },
      {
        key: 'materials',
        label: 'Materials',
        path: '/materials',
        icon: Scale,
        permission: 'materials.view',
        ready: true,
      },
      {
        key: 'cost-sheet',
        label: 'Cost Sheet',
        path: '/cost-sheet',
        icon: FileSpreadsheet,
        permission: 'cost_sheets.view',
        ready: true,
      },
      { key: 'cheques', label: 'Checks', path: '/cheques', icon: Receipt, permission: 'cheques.view', ready: true },
      {
        key: 'packing-material-statements',
        label: 'Packing material statements',
        path: '/packing-material-statements',
        icon: ClipboardList,
        permission: 'materials.view',
        ready: true,
        tables: ['finance_packing_workbooks', 'finance_material_stock_periods'],
      },
      {
        key: 'stock-working-conti',
        label: 'Raw & Packing Material Report (Conti)',
        path: '/stock-working/conti',
        icon: Sheet,
        permission: 'stock_working.view',
        ready: true,
        tables: ['finance_rpm_conti_records', 'finance_stock_working_imports'],
      },
      {
        key: 'stock-working-sspl',
        label: 'Raw & Packing Material Report (SSPL)',
        path: '/stock-working/sspl',
        icon: Sheet,
        permission: 'stock_working.view',
        ready: true,
        tables: ['finance_rpm_sspl_records', 'finance_stock_working_imports'],
      },
      {
        key: 'stock-working-ap',
        label: 'AP STOCK WORKING',
        path: '/stock-working/ap-stock-working',
        icon: Sheet,
        permission: 'stock_working.view',
        ready: true,
        tables: ['finance_ap_stock_working_records', 'finance_stock_working_imports'],
      },
      { key: 'payments', label: 'Payments', path: '/payments', icon: Wallet, permission: 'payments.view', ready: true },
      { key: 'expenses', label: 'Expenses', path: '/expenses', icon: WalletCards, permission: 'expenses.view', ready: true },
      { key: 'compliance', label: 'Licences & Compliance', path: '/compliance', icon: ShieldCheck, permission: 'compliance.view', ready: true },
      { key: 'profit-loss', label: 'Profit & Loss', path: '/profit-loss', icon: Scale, permission: 'profit_loss.view', ready: true },
    ],
  },
  {
    label: 'People',
    items: [
      { key: 'employees', label: 'Employees', path: '/employees', icon: Users, permission: 'employees.view', ready: true },
      { key: 'attendance', label: 'Attendance', path: '/attendance', icon: CalendarCheck, permission: 'attendance.view', ready: true },
      { key: 'vehicles', label: 'Vehicle Tracking', path: '/vehicles', icon: MapPin, permission: 'vehicles.view', ready: true },
    ],
  },
  {
    label: 'Business',
    items: [
      { key: 'excel', label: 'Excel Management', path: '/excel', icon: FileSpreadsheet, permission: 'excel.view', ready: true },
      { key: 'commissions', label: 'Competition / Commission', path: '/commissions', icon: Trophy, permission: 'commissions.view', ready: true },
      { key: 'customers', label: 'Customer Management', path: '/customers', icon: UserRound, permission: 'customers.view', ready: true },
      { key: 'reports', label: 'Reports', path: '/reports', icon: ChartColumn, permission: 'reports.view', ready: true },
      { key: 'website', label: 'Website Management', path: '/website', icon: Globe, permission: 'website.view', ready: true },
    ],
  },
  {
    label: 'System',
    items: [
      { key: 'notifications', label: 'Notifications', path: '/notifications', icon: Bell, permission: null, ready: true },
      { key: 'settings', label: 'Settings', path: '/settings', icon: Settings, permission: null, ready: true },
    ],
  },
]

export const ALL_NAV_ITEMS = NAVIGATION.flatMap((group) => group.items)
