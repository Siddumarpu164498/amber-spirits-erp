import {
  Building2,
  FileText,
  Globe,
  History,
  LayoutDashboard,
  Mail,
  Megaphone,
  Package,
  Scale,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/ui/Card'
import { Tabs, type TabItem } from '@/components/ui/Misc'
import { AnnouncementsTab } from './AnnouncementsTab'
import { BranchesTab } from './BranchesTab'
import { CatalogueTab } from './CatalogueTab'
import { ComplianceTab } from './ComplianceTab'
import { EnquiriesTab } from './EnquiriesTab'
import { HistoryTab } from './HistoryTab'
import { OverviewTab } from './OverviewTab'
import { PagesTab } from './PagesTab'

interface WebsiteTab extends TabItem {
  render: () => ReactNode
}

const TABS: WebsiteTab[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard />, render: () => null },
  { id: 'pages', label: 'Pages', icon: <FileText />, render: () => <PagesTab /> },
  { id: 'announcements', label: 'Banners & announcements', icon: <Megaphone />, render: () => <AnnouncementsTab /> },
  { id: 'catalogue', label: 'Catalogue', icon: <Package />, render: () => <CatalogueTab /> },
  { id: 'branches', label: 'Branches', icon: <Building2 />, render: () => <BranchesTab /> },
  { id: 'compliance', label: 'Compliance & licence', icon: <Scale />, render: () => <ComplianceTab /> },
  { id: 'enquiries', label: 'Enquiries', icon: <Mail />, render: () => <EnquiriesTab /> },
  { id: 'history', label: 'History', icon: <History />, render: () => <HistoryTab /> },
]

export function WebsitePage() {
  const [params, setParams] = useSearchParams()
  const active = TABS.find((tab) => tab.id === params.get('tab')) ?? TABS[0]

  const setTab = (id: string) => setParams(id === 'overview' ? {} : { tab: id })

  return (
    <>
      <PageHeader
        title="Website Management"
        description="Publish pages, catalogue and branch details for your licensed retail website. Drafts must be published before they appear publicly."
        eyebrow={
          <span className="inline-flex items-center gap-1.5 text-xs font-medium tracking-wide text-wine-700 uppercase dark:text-wine-300">
            <Globe className="size-3.5" />
            Customer website CMS
          </span>
        }
      />
      <div className="mb-6">
        <Tabs tabs={TABS} active={active.id} onChange={setTab} />
      </div>
      <div key={active.id} className="animate-fade-in">
        {active.id === 'overview' ? <OverviewTab onNavigate={setTab} /> : active.render()}
      </div>
    </>
  )
}
