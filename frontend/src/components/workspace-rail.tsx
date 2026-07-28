import { Bell, Command, HelpCircle, LogOut, Plus } from 'lucide-react'
import type { Organization, User } from '../types'
import { useUIStore } from '../store/ui-store'
import { initials } from '../lib/utils'
import { Avatar } from './ui/avatar'
import { Tooltip } from './ui/tooltip'

export function WorkspaceRail({ organizations, activeOrganization, user, onLogout }: { organizations: Organization[]; activeOrganization: Organization; user: User; onLogout: () => void }) {
  const setSession = useUIStore((state) => state.setSession)
  return (
    <aside className="hidden w-[72px] shrink-0 flex-col items-center border-r border-white/5 bg-slate-950 py-3 text-white md:flex">
      <div className="mb-4 flex size-11 items-center justify-center rounded-2xl bg-brand-500 shadow-lg shadow-brand-500/20"><Command className="size-5" /></div>
      <div className="h-px w-8 bg-white/10" />
      <nav className="scrollbar-dark mt-4 flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto px-2">
        {organizations.map((organization) => (
          <Tooltip key={organization.id} label={organization.name}>
            <button onClick={() => organization.id !== activeOrganization.id && setSession(organization.id)} className={`relative flex size-10 items-center justify-center rounded-xl text-xs font-bold transition ${organization.id === activeOrganization.id ? 'bg-brand-500 text-white' : 'bg-slate-800 text-slate-300 hover:rounded-lg hover:bg-slate-700'}`} aria-label={organization.name}>
              {initials(organization.name)}
              {organization.id === activeOrganization.id && <span className="absolute -left-[15px] h-6 w-1 rounded-r-full bg-brand-400" />}
            </button>
          </Tooltip>
        ))}
        <Tooltip label="Add organization"><button className="flex size-10 items-center justify-center rounded-xl border border-dashed border-slate-700 text-slate-400 transition hover:border-brand-400 hover:text-brand-300"><Plus className="size-4" /></button></Tooltip>
      </nav>
      <div className="mt-3 flex flex-col items-center gap-3">
        <Tooltip label="Notifications"><button className="relative rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"><Bell className="size-5" /><span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-rose-400" /></button></Tooltip>
        <Tooltip label="Help"><button className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"><HelpCircle className="size-5" /></button></Tooltip>
        <Tooltip label={`Sign out ${user.name}`}><button onClick={onLogout} className="group relative"><Avatar name={user.name} className="size-9 rounded-xl transition group-hover:opacity-30" status="online" /><LogOut className="pointer-events-none absolute inset-0 m-auto hidden size-4 group-hover:block" /></button></Tooltip>
      </div>
    </aside>
  )
}
