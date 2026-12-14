'use client'

export type ViewMode = 'active' | 'history'

export default function ViewTabs({
  value,
  onChange,
  activeCount,
  historyCount,
  activeLabel = 'Active',
  historyLabel = 'History',
}: {
  value: ViewMode
  onChange: (v: ViewMode) => void
  activeCount: number
  historyCount: number
  activeLabel?: string
  historyLabel?: string
}) {
  const tab = (mode: ViewMode, label: string, count: number) => (
    <button
      type="button"
      onClick={() => onChange(mode)}
      className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
        value === mode
          ? 'border-blue-600 text-blue-700'
          : 'border-transparent text-slate-500 hover:text-slate-800'
      }`}
    >
      {label}
      <span
        className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
          value === mode ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'
        }`}
      >
        {count}
      </span>
    </button>
  )

  return (
    <div className="no-print flex border-b border-slate-200">
      {tab('active', activeLabel, activeCount)}
      {tab('history', historyLabel, historyCount)}
    </div>
  )
}
