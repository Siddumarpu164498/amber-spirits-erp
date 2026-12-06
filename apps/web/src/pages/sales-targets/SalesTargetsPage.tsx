import { CalendarCheck, ChartColumn, Target } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Badge, ErrorState } from '@/components/ui/Feedback'
import { Tabs, type TabItem } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { salesTargetsService } from '@/services/sales-targets.service'
import { AchievementTab } from './AchievementTab'
import { BeatPlanTab } from './BeatPlanTab'
import { currentPeriod, inputToPeriod, periodLabel, periodToInput, type Period } from './salesTargetsShared'
import { TargetsTab } from './TargetsTab'

type TabId = 'achievement' | 'targets' | 'beat'

export function SalesTargetsPage() {
  const { can } = useAuth()
  const canManage = can('sales_targets.update')
  const canPlan = can('sales_targets.create')
  const [period, setPeriod] = useState<Period>(currentPeriod)
  const [tab, setTab] = useState<TabId>('achievement')
  const meta = useAsync(() => salesTargetsService.meta(), [])

  const tabs: TabItem[] = [
    { id: 'achievement', label: 'Achievement', icon: <ChartColumn /> },
    ...(canManage ? [{ id: 'targets', label: 'Targets', icon: <Target /> }] : []),
    { id: 'beat', label: 'Beat plan', icon: <CalendarCheck /> },
  ]
  const activeTab: TabId = tab === 'targets' && !canManage ? 'achievement' : tab

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>{periodLabel(period)}</Badge>}
        title="Sales Targets"
        description="Monthly case targets per depot and sales person against actual depot offtake from the government sheets, plus field visit planning."
        actions={
          activeTab !== 'beat' ? (
            <Input
              type="month"
              aria-label="Month"
              value={periodToInput(period)}
              onChange={(e) => {
                const next = inputToPeriod(e.target.value)
                if (next) setPeriod(next)
              }}
              wrapperClassName="w-full sm:w-44"
              className="w-full"
            />
          ) : undefined
        }
      />

      <div className="mb-5">
        <Tabs tabs={tabs} active={activeTab} onChange={(id) => setTab(id as TabId)} />
      </div>

      {meta.error && !meta.data ? (
        <ErrorState message={errorMessage(meta.error)} onRetry={meta.reload} />
      ) : activeTab === 'achievement' ? (
        <AchievementTab period={period} meta={meta.data} />
      ) : activeTab === 'targets' ? (
        <TargetsTab period={period} meta={meta.data} />
      ) : (
        <BeatPlanTab meta={meta.data} canPlan={canPlan} canManage={canManage} />
      )}
    </>
  )
}
