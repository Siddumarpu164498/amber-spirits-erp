import { Activity, Building, History, KeyRound, ShieldCheck, UserRound, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/ui/Card'
import { Tabs, type TabItem } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { ActivityTab, LoginHistoryTab } from './AuditTabs'
import { BusinessSettingsTab } from './BusinessSettingsTab'
import { ProfileTab } from './ProfileTab'
import { RolesTab } from './RolesTab'
import { SecurityTab } from './SecurityTab'
import { UsersTab } from './UsersTab'

interface SettingsTab extends TabItem {
  permission: string | null
  render: () => ReactNode
}

const TABS: SettingsTab[] = [
  { id: 'profile', label: 'Profile', icon: <UserRound />, permission: null, render: () => <ProfileTab /> },
  { id: 'security', label: 'Password & sessions', icon: <KeyRound />, permission: null, render: () => <SecurityTab /> },
  { id: 'business', label: 'Business', icon: <Building />, permission: 'settings.view', render: () => <BusinessSettingsTab /> },
  { id: 'users', label: 'Users', icon: <Users />, permission: 'users.view', render: () => <UsersTab /> },
  { id: 'roles', label: 'Roles & permissions', icon: <ShieldCheck />, permission: 'roles.view', render: () => <RolesTab /> },
  { id: 'login-history', label: 'Login history', icon: <History />, permission: 'audit.view', render: () => <LoginHistoryTab /> },
  { id: 'activity', label: 'Activity log', icon: <Activity />, permission: 'audit.view', render: () => <ActivityTab /> },
]

export function SettingsPage() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const tabs = TABS.filter((tab) => tab.permission === null || can(tab.permission))
  const active = tabs.find((tab) => tab.id === params.get('tab')) ?? tabs[0]

  return (
    <>
      <PageHeader title="Settings" description="Manage your profile, security, business rules, staff accounts, role permissions and audit trail." />
      <div className="mb-6">
        <Tabs tabs={tabs} active={active.id} onChange={(id) => setParams({ tab: id })} />
      </div>
      <div key={active.id} className="animate-fade-in">
        {active.render()}
      </div>
    </>
  )
}
