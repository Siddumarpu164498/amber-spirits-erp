# Frontend conventions (Wine Shop Manager)

Read this before adding a module page. The backend (Express 5 + Postgres) is complete and tested; pages
must call the real API and show only real data.

## Stack
Vite 8, React 19, TypeScript 7 (strict), Tailwind v4, react-router 7, lucide-react icons, recharts 3,
axios, xlsx, jspdf + jspdf-autotable, leaflet + react-leaflet. Path alias `@/` = `frontend/src`.
No new npm dependencies.

## API
- `import { get, getPage, send, sendForm, download, errorMessage, ApiError } from '@/lib/api'`
  - `get<T>(url, params)` unwraps `{ data }`; `getPage<T>(url, params)` returns `{ data: T[], pagination: { page, pageSize, total } }`
    (some list endpoints add extra keys such as `summary`/`counts`; use `api.get` from the same module to read them).
  - `send<T>('post'|'put'|'patch'|'delete', url, body)`; `sendForm<T>(url, 'file', file, fields)` for multipart.
  - Errors are `ApiError { status, code, message, fields }`; `fields` maps field names to messages on 422 VALIDATION_ERROR.
    Show `fields[name]` under inputs and `errorMessage(err)` in a toast.
- Base URL is `/api` (Vite proxies to the backend on :4000). Routes are mounted as `/api/<module>`; read the backend
  route file for each endpoint's exact query/body schema (zod) and response shape. Do not guess field names.
- Money comes back as JS numbers; DATE columns as `'YYYY-MM-DD'` strings; timestamps as ISO strings.
- Branch scope: send `branch_id` from `useBranchParam()` (header branch selector). Omitting it = all branches the user may see.
- Date-filtered endpoints accept `range` (`today|yesterday|last_7_days|last_30_days|this_month|previous_month|this_year|custom`)
  plus `from`/`to` for custom → use `DateRangeFilter` + `rangeParams()`.

## Shared building blocks (reuse; don't re-implement)
- Layout: `PageHeader`, `Card`, `CardHeader`, `StatCard` (`@/components/ui/Card`); `Tabs`, `Pagination`, `Dropdown`, `MenuItem`,
  `Avatar` (`@/components/ui/Misc`); `Modal` (`@/components/ui/Modal`); `Button` (`@/components/ui/Button`);
  `Input`, `Select`, `Textarea`, `Switch`, `Checkbox` (`@/components/ui/Field`);
  `Badge`, `Skeleton`, `EmptyState`, `ErrorState` (`@/components/ui/Feedback`).
- Data: `DataTable` + `Column<T>` (`@/components/data/DataTable`), `FilterBar`, `SearchInput`, `DateRangeFilter`,
  `rangeParams`, `describeRange` (`@/components/data/Filters`), `ExportMenu` (`@/components/data/ExportMenu`, Excel/PDF/print),
  `MiniStat`, `toneFor(status)`, `humanize()` (`@/components/data/Stats`), `ImageUpload`, `DocumentsPanel`
  (attachments for supplier/purchase/cheque/expense/vehicle/employee/receipt/payment).
- Hooks: `useAsync(fn, deps)` → `{ data, loading, error, reload, setData }`; `useListQuery(resetOn)` → page/search/branch params;
  `useBranchParam()`; `useDebounce`.
- Context: `useAuth()` → `{ can(perm), canAny(...) }`; `useSession()` → `{ user, isCompanyWide, branches }`;
  `useBranch()` → `{ selectedBranchId, branches }` (`ALL_BRANCHES = 'all'`); `useToast()` → `success/error/info/warning`;
  `useConfirm()` → `await confirm({ title, message, confirmLabel, danger })`.
- Formatting: `formatCurrency`, `formatCompactCurrency`, `formatNumber`, `formatDate`, `formatDateTime`, `timeAgo`, `cn` (`@/lib/format`).
- Export/print helpers: `exportToExcel`, `exportToPdf`, `printTable`, `printHtml`, `escapeHtml` (`@/lib/export`).
- Reference page for look & feel: `src/pages/branches/BranchesPage.tsx` (+ `BranchFormModal.tsx`).

## Rules
- Every button, filter, tab and chart must work against the API. No placeholder data, no mock numbers, no "coming soon".
- Hide or disable actions the user lacks permission for (`can('module.action')`); the API enforces it anyway.
- Destructive or irreversible actions (void, delete, cancel, approve payment, clear cheque…) need `useConfirm`.
- Show toasts on success/failure, skeletons while loading, `EmptyState` when empty, `ErrorState` on load failure.
- Responsive: usable from 360px phones to desktops (tables scroll horizontally; forms stack on mobile; modals are full-width on phones).
- Accessible: labels on inputs, `aria-label` on icon-only buttons, keyboard-usable controls.
- Use semantic Tailwind classes from the existing design (wine/gold palette, `surface`, `field`, dark mode `dark:` variants).
- Put module types in `src/types/<module>.ts` and API calls in `src/services/<module>.service.ts`.
  Do NOT edit shared files (`App.tsx`, `config/navigation.ts`, `types/index.ts`, `components/ui/*`, `components/data/*`,
  `lib/*`, `hooks/*`, `context/*`) — other agents work in parallel. If something shared is missing, build it inside your module folder.
- Typecheck with `npx tsc -b` from `frontend/` and fix every error in YOUR files (ignore errors in files you don't own;
  others are editing concurrently).
