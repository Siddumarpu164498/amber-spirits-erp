import { ArrowLeft, Database, Lock, MapPinOff } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Badge, EmptyState } from '@/components/ui/Feedback'
import type { NavItem } from '@/config/navigation'
import { useAuth } from '@/context/AuthContext'
import { useBranch, ALL_BRANCHES } from '@/context/BranchContext'

export function ForbiddenPage() {
  return (
    <Card className="mt-6">
      <EmptyState
        icon={<Lock />}
        title="You don't have access to this module"
        description="Your role doesn't include permission to view this page. Ask an administrator if you need access."
        action={
          <Link to="/">
            <Button variant="outline" icon={<ArrowLeft className="size-4" />}>Back to dashboard</Button>
          </Link>
        }
      />
    </Card>
  )
}

export function NotFoundPage() {
  return (
    <Card className="mt-6">
      <EmptyState
        icon={<MapPinOff />}
        title="Page not found"
        description="The page you're looking for doesn't exist or has moved."
        action={
          <Link to="/">
            <Button variant="outline" icon={<ArrowLeft className="size-4" />}>Back to dashboard</Button>
          </Link>
        }
      />
    </Card>
  )
}

/**
 * Placeholder for modules scheduled for the next build phase. It is intentionally
 * explicit that the screen is not yet functional rather than showing fake data.
 */
export function ModulePendingPage({ item }: { item: NavItem }) {
  const { can } = useAuth()
  const { selectedBranchId, selectedBranch, allLabel } = useBranch()
  const module = item.permission?.split('.')[0]
  const actions = ['create', 'update', 'delete'].filter((action) => module && can(`${module}.${action}`))

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="gold">Next build phase</Badge>}
        title={item.label}
        description={`Scope: ${selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? '')}`}
      />
      <Card>
        <EmptyState
          icon={<item.icon />}
          title={`${item.label} is not built yet`}
          description="The foundation (authentication, permissions, branch scoping and database schema) is complete. This module's screens and APIs will be implemented in the next phase."
        />
        <div className="grid grid-cols-1 gap-4 border-t border-zinc-100 p-6 sm:grid-cols-2 dark:border-white/5">
          <div>
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wider text-zinc-500 uppercase">
              <Database className="size-3.5" /> Database tables ready
            </p>
            <div className="flex flex-wrap gap-1.5">
              {item.tables?.map((table) => <Badge key={table}>{table}</Badge>)}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wider text-zinc-500 uppercase">Your access</p>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="success">view</Badge>
              {actions.map((action) => <Badge key={action} tone="wine">{action}</Badge>)}
            </div>
          </div>
        </div>
      </Card>
    </>
  )
}
