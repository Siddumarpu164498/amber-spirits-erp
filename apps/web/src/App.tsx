import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from '@/components/layout/AppLayout'
import { GuestOnly, RequireAuth, RequirePermission } from '@/components/layout/Guards'
import { Skeleton } from '@/components/ui/Feedback'
import { ALL_NAV_ITEMS } from '@/config/navigation'
import { AuthProvider, useAuth } from '@/context/AuthContext'
import { BranchProvider } from '@/context/BranchContext'
import { ConfirmProvider } from '@/context/ConfirmContext'
import { ThemeProvider } from '@/context/ThemeContext'
import { ToastProvider } from '@/context/ToastContext'
import { LoginPage } from '@/pages/auth/LoginPage'
import { ForceChangePasswordPage, ForgotPasswordPage, ResetPasswordPage } from '@/pages/auth/PasswordRecoveryPages'
import { PortalSelectPage } from '@/pages/auth/PortalSelectPage'
import { ModulePendingPage, NotFoundPage } from '@/pages/system/StatusPages'

const DashboardPage = lazy(() => import('@/pages/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const BranchesPage = lazy(() => import('@/pages/branches/BranchesPage').then((m) => ({ default: m.BranchesPage })))
const SalesPage = lazy(() => import('@/pages/sales/SalesPage').then((m) => ({ default: m.SalesPage })))
const GovernmentPage = lazy(() => import('@/pages/government/GovernmentPage').then((m) => ({ default: m.GovernmentPage })))
const DepotWiseOutletPage = lazy(() =>
  import('@/pages/depot-wise-outlet/DepotWiseOutletPage').then((m) => ({ default: m.DepotWiseOutletPage })),
)
const UnitsPage = lazy(() => import('@/pages/units/UnitsPage').then((m) => ({ default: m.UnitsPage })))
const BatchesPage = lazy(() => import('@/pages/batches/BatchesPage').then((m) => ({ default: m.BatchesPage })))
const DepotSupplyPage = lazy(() => import('@/pages/depot-supply/DepotSupplyPage').then((m) => ({ default: m.DepotSupplyPage })))
const StocksPage = lazy(() => import('@/pages/stocks/StocksPage').then((m) => ({ default: m.StocksPage })))
const SalesTargetsPage = lazy(() => import('@/pages/sales-targets/SalesTargetsPage').then((m) => ({ default: m.SalesTargetsPage })))
const CompliancePage = lazy(() => import('@/pages/compliance/CompliancePage').then((m) => ({ default: m.CompliancePage })))
const ProductsPage = lazy(() => import('@/pages/products/ProductsPage').then((m) => ({ default: m.ProductsPage })))
const CategoriesPage = lazy(() => import('@/pages/categories/CategoriesPage').then((m) => ({ default: m.CategoriesPage })))
const InventoryPage = lazy(() => import('@/pages/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })))
const PurchasesPage = lazy(() => import('@/pages/purchases/PurchasesPage').then((m) => ({ default: m.PurchasesPage })))
const SuppliersPage = lazy(() => import('@/pages/suppliers/SuppliersPage').then((m) => ({ default: m.SuppliersPage })))
const FinancePage = lazy(() => import('@/pages/finance/FinancePage').then((m) => ({ default: m.FinancePage })))
const CostSheetPage = lazy(() => import('@/pages/finance/cost-sheet/CostSheetPage').then((m) => ({ default: m.CostSheetPage })))
const MaterialsPage = lazy(() => import('@/pages/finance/materials/MaterialsPage').then((m) => ({ default: m.MaterialsPage })))
const PackingMaterialStatementsPage = lazy(() =>
  import('@/pages/finance/packing/PackingMaterialStatementsPage').then((m) => ({
    default: m.PackingMaterialStatementsPage,
  })),
)
const PaymentsPage = lazy(() => import('@/pages/payments/PaymentsPage').then((m) => ({ default: m.PaymentsPage })))
const ChequesPage = lazy(() => import('@/pages/cheques/ChequesPage').then((m) => ({ default: m.ChequesPage })))
const ExpensesPage = lazy(() => import('@/pages/expenses/ExpensesPage').then((m) => ({ default: m.ExpensesPage })))
const ProfitLossPage = lazy(() => import('@/pages/profit-loss/ProfitLossPage').then((m) => ({ default: m.ProfitLossPage })))
const EmployeesPage = lazy(() => import('@/pages/employees/EmployeesPage').then((m) => ({ default: m.EmployeesPage })))
const AttendancePage = lazy(() => import('@/pages/attendance/AttendancePage').then((m) => ({ default: m.AttendancePage })))
const VehiclesPage = lazy(() => import('@/pages/vehicles/VehiclesPage').then((m) => ({ default: m.VehiclesPage })))
const ExcelPage = lazy(() => import('@/pages/excel/ExcelPage').then((m) => ({ default: m.ExcelPage })))
const CommissionsPage = lazy(() => import('@/pages/commissions/CommissionsPage').then((m) => ({ default: m.CommissionsPage })))
const CustomersPage = lazy(() => import('@/pages/customers/CustomersPage').then((m) => ({ default: m.CustomersPage })))
const ReportsPage = lazy(() => import('@/pages/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const WebsitePage = lazy(() => import('@/pages/website/WebsitePage').then((m) => ({ default: m.WebsitePage })))
const NotificationsPage = lazy(() => import('@/pages/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })))
const SettingsPage = lazy(() => import('@/pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const SiteApp = lazy(() => import('@/site/SiteApp').then((m) => ({ default: m.SiteApp })))

function PageLoader({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <Skeleton className="h-10 w-72" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}
          </div>
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      }
    >
      {children}
    </Suspense>
  )
}

function guarded(permission: string | null, page: ReactNode) {
  return (
    <RequirePermission permission={permission}>
      <PageLoader>{page}</PageLoader>
    </RequirePermission>
  )
}

/** Users without dashboard access land on the first module they are allowed to open. */
function HomeRoute() {
  const { can } = useAuth()
  if (can('dashboard.view')) return <PageLoader><DashboardPage /></PageLoader>
  const first = ALL_NAV_ITEMS.find((item) => item.path !== '/' && (item.permission === null || can(item.permission)))
  return <Navigate to={first?.path ?? '/settings'} replace />
}

const PENDING_MODULES = ALL_NAV_ITEMS.filter((item) => !item.ready)

/**
 * The public customer website (/site) is opened directly by visitors, never via portal navigation,
 * so it renders without the auth/branch providers — no session lookup (and no 401) for anonymous visitors.
 */
function PublicSiteApp() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <ConfirmProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/site/*" element={<PageLoader><SiteApp /></PageLoader>} />
            </Routes>
          </BrowserRouter>
        </ConfirmProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}

export default function App() {
  if (window.location.pathname === '/site' || window.location.pathname.startsWith('/site/')) {
    return <PublicSiteApp />
  }
  return (
    <ThemeProvider>
      <ToastProvider>
        <ConfirmProvider>
          <AuthProvider>
            <BranchProvider>
              <BrowserRouter>
                <Routes>
                  <Route path="/site/*" element={<PageLoader><SiteApp /></PageLoader>} />

                  <Route element={<GuestOnly />}>
                    <Route path="/login" element={<PortalSelectPage />} />
                    <Route path="/login/:portal" element={<LoginPage />} />
                    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  </Route>
                  <Route path="/reset-password" element={<ResetPasswordPage />} />
                  <Route path="/change-password" element={<ForceChangePasswordPage />} />

                  <Route element={<RequireAuth />}>
                    <Route element={<AppLayout />}>
                      <Route index element={<HomeRoute />} />
                      <Route path="/branches" element={guarded('branches.view', <BranchesPage />)} />
                      <Route path="/sales" element={guarded('sales.view', <SalesPage />)} />
                      <Route path="/government" element={guarded('government.view', <GovernmentPage />)} />
                      <Route path="/depot-wise-outlet" element={guarded('depot_outlet.view', <DepotWiseOutletPage />)} />
                      <Route path="/units" element={guarded('units.view', <UnitsPage />)} />
                      <Route path="/batches" element={guarded('batches.view', <BatchesPage />)} />
                      <Route path="/depot-supply" element={guarded('depot_supply.view', <DepotSupplyPage />)} />
                      <Route path="/stocks" element={guarded('stocks.view', <StocksPage />)} />
                      <Route path="/sales-targets" element={guarded('sales_targets.view', <SalesTargetsPage />)} />
                      <Route path="/compliance" element={guarded('compliance.view', <CompliancePage />)} />
                      <Route path="/products" element={guarded('products.view', <ProductsPage />)} />
                      <Route path="/categories" element={guarded('categories.view', <CategoriesPage />)} />
                      <Route path="/inventory" element={guarded('inventory.view', <InventoryPage />)} />
                      <Route path="/purchases" element={guarded('purchases.view', <PurchasesPage />)} />
                      <Route path="/suppliers" element={guarded('suppliers.view', <SuppliersPage />)} />
                      <Route path="/finance" element={guarded('finance.view', <FinancePage />)} />
                      <Route path="/cost-sheet" element={guarded('cost_sheets.view', <CostSheetPage />)} />
                      <Route path="/materials" element={guarded('materials.view', <MaterialsPage />)} />
                      <Route
                        path="/packing-material-statements"
                        element={guarded('materials.view', <PackingMaterialStatementsPage />)}
                      />
                      <Route path="/payments" element={guarded('payments.view', <PaymentsPage />)} />
                      <Route path="/cheques" element={guarded('cheques.view', <ChequesPage />)} />
                      <Route path="/expenses" element={guarded('expenses.view', <ExpensesPage />)} />
                      <Route path="/profit-loss" element={guarded('profit_loss.view', <ProfitLossPage />)} />
                      <Route path="/employees" element={guarded('employees.view', <EmployeesPage />)} />
                      <Route path="/attendance" element={guarded('attendance.view', <AttendancePage />)} />
                      <Route path="/vehicles" element={guarded('vehicles.view', <VehiclesPage />)} />
                      <Route path="/excel" element={guarded('excel.view', <ExcelPage />)} />
                      <Route path="/commissions" element={guarded('commissions.view', <CommissionsPage />)} />
                      <Route path="/customers" element={guarded('customers.view', <CustomersPage />)} />
                      <Route path="/reports" element={guarded('reports.view', <ReportsPage />)} />
                      <Route path="/website" element={guarded('website.view', <WebsitePage />)} />
                      <Route path="/notifications" element={<PageLoader><NotificationsPage /></PageLoader>} />
                      <Route path="/settings" element={<PageLoader><SettingsPage /></PageLoader>} />
                      {PENDING_MODULES.map((item) => (
                        <Route
                          key={item.key}
                          path={item.path}
                          element={
                            <RequirePermission permission={item.permission}>
                              <ModulePendingPage item={item} />
                            </RequirePermission>
                          }
                        />
                      ))}
                      <Route path="*" element={<NotFoundPage />} />
                    </Route>
                  </Route>
                </Routes>
              </BrowserRouter>
            </BranchProvider>
          </AuthProvider>
        </ConfirmProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}
