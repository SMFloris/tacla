import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Hash, LoaderCircle, RefreshCw, Search, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../lib/api'
import { Button } from './ui/button'
import { Dialog, DialogContent } from './ui/dialog'

export function ChannelListDialog({ open, networkID, networkName, canJoin, onOpenChange, onJoin }: { open: boolean; networkID: number; networkName: string; canJoin: boolean; onOpenChange: (open: boolean) => void; onJoin: (channel: string) => void }) {
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState('')
  const key = ['irc-channel-list', networkID]
  const channels = useQuery({ queryKey: key, queryFn: () => api.connectionChannels(networkID), enabled: open && networkID > 0, retry: false })
  const refresh = useMutation({ mutationFn: () => api.connectionChannels(networkID, true), onSuccess: (value) => queryClient.setQueryData(key, value) })
  const visible = useMemo(() => (channels.data?.channels ?? []).filter((channel) => `${channel.name} ${channel.topic}`.toLowerCase().includes(filter.toLowerCase())), [channels.data, filter])
  const error = refresh.error ?? channels.error
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-5xl" title={`Channels on ${networkName}`} description={channels.data ? `Cached ${new Date(channels.data.cached_at).toLocaleString()}. Refresh to request a new IRC LIST.` : 'Loading the cached IRC channel list, or requesting it for the first time.'}>
    <div className="mb-4 flex gap-2"><label className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter channels or topics" className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-brand-400" /></label><Button variant="secondary" disabled={refresh.isPending || networkID === 0} onClick={() => refresh.mutate()}><RefreshCw className={`mr-2 size-4 ${refresh.isPending ? 'animate-spin' : ''}`} />Refresh</Button></div>
    {error && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{error instanceof Error ? error.message : 'Could not load the channel list.'}</p>}
    {channels.isLoading ? <div className="flex h-64 items-center justify-center"><LoaderCircle className="size-7 animate-spin text-brand-500" /></div> : visible.length === 0 ? <div className="flex h-48 items-center justify-center text-sm text-slate-500">No matching channels.</div> : <div className="grid max-h-[60vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2">{visible.map((channel) => <button key={channel.name} type="button" disabled={!canJoin} onClick={() => { onJoin(channel.name); onOpenChange(false) }} className="rounded-xl border border-slate-200 p-4 text-left transition hover:border-brand-300 hover:bg-brand-50/30 disabled:cursor-not-allowed disabled:opacity-60"><div className="flex items-center gap-2"><Hash className="size-4 text-brand-500" /><span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{channel.name.replace(/^#/, '')}</span><span className="flex items-center gap-1 text-xs text-slate-400"><Users className="size-3" />{channel.users}</span></div><p className="mt-2 line-clamp-2 min-h-10 text-xs leading-5 text-slate-500">{channel.topic || 'No topic'}</p></button>)}</div>}
  </DialogContent></Dialog>
}
