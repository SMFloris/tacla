import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Hash, LoaderCircle, Lock, MessageCircle, Plus, Search, Settings, Users, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, APIError } from '../lib/api'
import { queryKeys } from '../hooks/use-workspace'
import { cn } from '../lib/utils'
import { useUIStore } from '../store/ui-store'
import type { Channel, Organization, OrganizationUser, User } from '../types'
import type { ConnectionStatus } from '../hooks/use-realtime'
import { Button } from './ui/button'
import { Dialog, DialogContent } from './ui/dialog'

interface Props {
  organization: Organization
  channels: Channel[]
  membership: OrganizationUser
  memberships: OrganizationUser[]
  users: User[]
  userID: number
  connection: ConnectionStatus
}

export function ChannelSidebar({ organization, channels, membership, memberships, users, userID, connection }: Props) {
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [channelName, setChannelName] = useState('')
  const [isPublic, setIsPublic] = useState(true)
  const [selectedUsers, setSelectedUsers] = useState<Set<number>>(() => new Set([userID]))
  const selectedChannelID = useUIStore((state) => state.channelID)
  const selectChannel = useUIStore((state) => state.selectChannel)
  const mobileOpen = useUIStore((state) => state.mobileSidebarOpen)
  const setMobileOpen = useUIStore((state) => state.setMobileSidebarOpen)
  const drafts = useUIStore((state) => state.drafts)
  const privateChannels = channels.filter((channel) => !channel.is_public)
  const accessQueries = useQueries({
    queries: privateChannels.map((channel) => ({ queryKey: queryKeys.channelUsers(channel.id), queryFn: () => api.channelUsers(channel.id), staleTime: 15_000 })),
  })
  const accessiblePrivate = new Set(privateChannels.filter((_, index) => accessQueries[index]?.data?.some((member) => member.user_id === userID)).map((channel) => channel.id))
  const visible = useMemo(() => channels.filter((channel) => (channel.is_public || accessiblePrivate.has(channel.id)) && channel.name.toLowerCase().includes(filter.toLowerCase())), [accessiblePrivate, channels, filter])
  const normal = visible.filter((channel) => channel.type === 'normal')
  const direct = visible.filter((channel) => channel.type === 'dm')
  const organizationMembers = useMemo(() => {
    const memberIDs = new Set(memberships.map((item) => item.user_id))
    return users.filter((user) => memberIDs.has(user.id))
  }, [memberships, users])

  const createChannel = useMutation({
    mutationFn: async () => {
      const assignments = new Set(selectedUsers)
      assignments.add(userID)
      return api.createChannel({
        org_id: organization.id,
        type: 'normal',
        name: channelName.trim(),
        is_public: isPublic,
        ...(!isPublic ? { user_ids: [...assignments] } : {}),
      })
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.channels(organization.id) })
      if (!created.is_public) await queryClient.invalidateQueries({ queryKey: queryKeys.channelUsers(created.id) })
      selectChannel(created.id)
      setCreateOpen(false)
      setChannelName('')
      setIsPublic(true)
      setSelectedUsers(new Set([userID]))
    },
  })

  const toggleUser = (memberID: number) => {
    if (memberID === userID) return
    setSelectedUsers((current) => {
      const next = new Set(current)
      if (next.has(memberID)) next.delete(memberID)
      else next.add(memberID)
      return next
    })
  }

  useEffect(() => {
    if (accessQueries.some((query) => query.isLoading) || filter) return
    if (!visible.some((channel) => channel.id === selectedChannelID) && visible[0]) selectChannel(visible[0].id)
  }, [accessQueries, filter, selectChannel, selectedChannelID, visible])

  const item = (channel: Channel) => {
    const selected = selectedChannelID === channel.id
    const hasDraft = Boolean(drafts[`${userID}:${channel.id}`]?.trim())
    return (
      <button key={channel.id} onClick={() => selectChannel(channel.id)} className={cn('group flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm transition', selected ? 'bg-white/12 font-semibold text-white' : 'text-slate-300 hover:bg-white/[.07] hover:text-white')}>
        {channel.type === 'dm' ? <MessageCircle className="size-4 opacity-70" /> : channel.is_public ? <Hash className="size-4 opacity-70" /> : <Lock className="size-3.5 opacity-70" />}
        <span className="min-w-0 flex-1 truncate">{channel.name}</span>
        {hasDraft && <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">draft</span>}
      </button>
    )
  }

  return (
    <>
      {mobileOpen && <button className="fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-sm md:hidden" onClick={() => setMobileOpen(false)} aria-label="Close sidebar" />}
      <aside className={cn('fixed inset-y-0 left-0 z-40 flex w-[286px] shrink-0 flex-col border-r border-white/5 bg-slate-900 text-white transition-transform duration-200 md:static md:z-auto md:w-[264px] md:translate-x-0', mobileOpen ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-16 items-center gap-3 border-b border-white/[.07] px-4">
          <button className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <span className="truncate text-[15px] font-bold">{organization.name}</span><ChevronDown className="size-4 text-slate-400" />
          </button>
          <span className={cn('size-2 rounded-full', connection === 'connected' ? 'bg-emerald-400' : connection === 'connecting' ? 'bg-amber-400' : 'bg-slate-500')} title={connection} />
          <Button variant="dark" size="icon" className="size-8"><Settings className="size-4" /></Button>
          <button className="rounded-lg p-1 text-slate-400 hover:bg-white/10 md:hidden" onClick={() => setMobileOpen(false)}><X className="size-5" /></button>
        </div>
        <div className="px-3 py-3">
          <label className="relative block">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter conversations" className="h-9 w-full rounded-lg border border-white/[.08] bg-slate-950/40 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-brand-400/50" />
          </label>
        </div>
        <nav className="scrollbar-dark min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <div className="mb-5">
            <div className="mb-1 flex h-8 items-center px-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><span className="flex-1">Channels</span>{membership.role === 'admin' && <button className="rounded p-1 hover:bg-white/10 hover:text-white" onClick={() => { setCreateOpen(true); createChannel.reset() }} aria-label="Create channel"><Plus className="size-3.5" /></button>}</div>
            <div className="space-y-0.5">{normal.map(item)}</div>
            {normal.length === 0 && <p className="px-3 py-2 text-xs text-slate-500">No channels found</p>}
          </div>
          <div>
            <div className="mb-1 flex h-8 items-center px-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><span className="flex-1">Direct messages</span><button className="rounded p-1 hover:bg-white/10 hover:text-white"><Plus className="size-3.5" /></button></div>
            <div className="space-y-0.5">{direct.map(item)}</div>
            {direct.length === 0 && <p className="px-3 py-2 text-xs text-slate-500">No direct messages</p>}
          </div>
        </nav>
        <div className="border-t border-white/[.07] p-3">
          <button className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/[.06]">
            <span className="flex size-8 items-center justify-center rounded-lg bg-brand-500/15 text-brand-300"><Users className="size-4" /></span>
            <span><span className="block text-sm font-medium">{membership.role === 'admin' ? 'Administrator' : 'Member'}</span><span className="block text-xs text-slate-500">Workspace permissions</span></span>
          </button>
        </div>
      </aside>
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent title="Create a channel" description="Public channels are open to everyone in this organization. Private channels are invitation-only.">
          <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); createChannel.mutate() }}>
            <label className="block">
              <span className="mb-2 block text-sm font-semibold text-slate-700">Name</span>
              <input autoFocus required maxLength={80} value={channelName} onChange={(event) => setChannelName(event.target.value)} placeholder="project-updates" className="h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100" />
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3.5">
              <input type="checkbox" checked={isPublic} onChange={(event) => setIsPublic(event.target.checked)} className="mt-0.5 size-4 accent-brand-600" />
              <span><span className="block text-sm font-semibold text-slate-800">Public channel</span><span className="mt-0.5 block text-xs leading-5 text-slate-500">Every organization member can find and join it.</span></span>
            </label>
            {!isPublic && (
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-slate-700">Private channel members</legend>
                <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                  {organizationMembers.map((user) => (
                    <label key={user.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 hover:bg-slate-50">
                      <input type="checkbox" checked={selectedUsers.has(user.id) || user.id === userID} disabled={user.id === userID} onChange={() => toggleUser(user.id)} className="size-4 accent-brand-600" />
                      <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{user.name}</span>
                      {user.id === userID && <span className="text-xs text-slate-400">You</span>}
                    </label>
                  ))}
                </div>
                <p className="mt-2 text-xs text-slate-500">You are included so the new private channel remains visible to you.</p>
              </fieldset>
            )}
            {createChannel.isError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{createChannel.error instanceof APIError ? createChannel.error.message : 'Could not create the channel.'}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!channelName.trim() || createChannel.isPending}>{createChannel.isPending && <LoaderCircle className="size-4 animate-spin" />} Create channel</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
