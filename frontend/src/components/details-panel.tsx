import { FileText, Hash, Link2, Lock, MoreHorizontal, Search, UserPlus, X } from 'lucide-react'
import { useChannelUsers } from '../hooks/use-workspace'
import { useUIStore } from '../store/ui-store'
import type { Channel, User } from '../types'
import { Avatar } from './ui/avatar'
import { Button } from './ui/button'

export function DetailsPanel({ channel, users }: { channel: Channel; users: User[] }) {
  const open = useUIStore((state) => state.detailsOpen)
  const setOpen = useUIStore((state) => state.setDetailsOpen)
  const presence = useUIStore((state) => state.presence)
  const channelUsers = useChannelUsers(channel.id)
  if (!open) return null
  const members = users.filter((user) => channelUsers.data?.some((member) => member.user_id === user.id))

  return (
    <aside className="hidden w-[310px] shrink-0 flex-col border-l border-slate-200 bg-slate-50/70 xl:flex">
      <header className="flex h-16 items-center border-b border-slate-200 px-5"><h2 className="flex-1 text-sm font-bold text-slate-900">Conversation details</h2><Button variant="ghost" size="icon" className="size-8" onClick={() => setOpen(false)}><X className="size-4" /></Button></header>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">{channel.is_public ? <Hash className="size-6" /> : <Lock className="size-5" />}</div>
          <h3 className="mt-3 font-bold text-slate-950">{channel.name}</h3>
          <p className="mt-1 text-xs text-slate-500">{channel.is_public ? 'Public channel' : 'Private conversation'}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button variant="secondary" size="icon"><UserPlus className="size-4" /></Button><Button variant="secondary" size="icon"><Search className="size-4" /></Button><Button variant="secondary" size="icon"><MoreHorizontal className="size-4" /></Button>
          </div>
        </div>

        <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center"><h3 className="flex-1 text-xs font-bold uppercase tracking-wider text-slate-500">Members</h3><span className="text-xs text-slate-400">{members.length}</span></div>
          <div className="mt-3 space-y-1">
            {members.slice(0, 6).map((user) => <div key={user.id} className="flex items-center gap-3 rounded-xl px-1 py-2"><Avatar name={user.name} className="size-8 rounded-lg" status={presence[user.id] ?? 'offline'} /><span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-700">{user.name}</span></div>)}
            {members.length === 0 && <p className="py-2 text-sm text-slate-400">No assigned members</p>}
          </div>
        </section>

        <section className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <button className="flex w-full items-center gap-3 border-b border-slate-100 px-4 py-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"><FileText className="size-4 text-slate-400" /><span className="flex-1 text-left">Shared files</span><span className="text-xs text-slate-400">0</span></button>
          <button className="flex w-full items-center gap-3 px-4 py-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"><Link2 className="size-4 text-slate-400" /><span className="flex-1 text-left">Shared links</span><span className="text-xs text-slate-400">0</span></button>
        </section>

        <div className="mt-4 rounded-xl bg-slate-100 px-3 py-3 text-[11px] leading-5 text-slate-500"><span className="font-semibold text-slate-600">IRC target</span><code className="mt-1 block break-all">{channel.irc_name}</code></div>
      </div>
    </aside>
  )
}
