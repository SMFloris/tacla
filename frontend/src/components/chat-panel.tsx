import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AtSign, Hash, Info, Menu, Paperclip, Search, Send, Smile, Star, WifiOff, X } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { offlineStore } from '../lib/indexed-db'
import { loadMessageHistory } from '../lib/message-history'
import { formatDay, formatTime } from '../lib/utils'
import { queryKeys, useChannelUsers } from '../hooks/use-workspace'
import type { ConnectionStatus } from '../hooks/use-realtime'
import { useUIStore } from '../store/ui-store'
import type { Channel, Message, Organization, User } from '../types'
import { Avatar } from './ui/avatar'
import { Button } from './ui/button'

interface Props {
  organization: Organization
  channel: Channel
  currentUser: User
  users: User[]
  connection: ConnectionStatus
  sendMessage: (channelID: number, content: string) => boolean
}

const EMPTY_TYPING_USERS: number[] = []

export function ChatPanel({ organization, channel, currentUser, users, connection, sendMessage }: Props) {
  const queryClient = useQueryClient()
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search.trim())
  const draftKey = `${currentUser.id}:${channel.id}`
  const draft = useUIStore((state) => state.drafts[draftKey] ?? '')
  const setDraft = useUIStore((state) => state.setDraft)
  const setDetailsOpen = useUIStore((state) => state.setDetailsOpen)
  const setMobileSidebarOpen = useUIStore((state) => state.setMobileSidebarOpen)
  const typingIDs = useUIStore((state) => state.typing[channel.id] ?? EMPTY_TYPING_USERS)
	const channelVisit = useUIStore((state) => state.channelVisit)
	const channelVisitedAt = useUIStore((state) => state.channelVisitedAt)
  const messageEnd = useRef<HTMLDivElement>(null)
  const markedRead = useRef('')
  const channelUsers = useChannelUsers(channel.id)

  useEffect(() => {
    let active = true
    offlineStore.getDraft(currentUser.id, channel.id).then((cached) => {
      if (active && cached && !useUIStore.getState().drafts[draftKey]) setDraft(draftKey, cached)
    }).catch(() => undefined)
    return () => { active = false }
  }, [channel.id, currentUser.id, draftKey, setDraft])

  useEffect(() => {
    const timer = window.setTimeout(() => offlineStore.setDraft(currentUser.id, channel.id, draft).catch(() => undefined), 250)
    return () => window.clearTimeout(timer)
  }, [channel.id, currentUser.id, draft])

  const messages = useQuery({
    queryKey: queryKeys.messages(organization.id, channel.id, deferredSearch),
    queryFn: () => loadMessageHistory(organization.id, channel.id, deferredSearch),
	staleTime: 0,
    retry: 1,
  })

  const readMutation = useMutation({
    mutationFn: async (timestamp: string) => {
      const existing = channelUsers.data?.find((member) => member.user_id === currentUser.id)
      if (existing) return api.updateChannelUser(existing.id, { user_id: currentUser.id, channel_id: channel.id, last_read_timestamp: timestamp })
      if (channel.is_public) return api.createChannelUser({ user_id: currentUser.id, channel_id: channel.id, last_read_timestamp: timestamp })
      return null
    },
    onSuccess: (updated) => {
      if (!updated) return
      queryClient.setQueryData(queryKeys.channelUsers(channel.id), (current: typeof channelUsers.data) => [...(current?.filter((member) => member.id !== updated.id) ?? []), updated])
    },
  })

  useEffect(() => {
	const visitKey = `${channel.id}:${channelVisit}`
	if (!channelUsers.data || markedRead.current === visitKey) return
	markedRead.current = visitKey
	readMutation.mutate(channelVisitedAt || new Date().toISOString())
  }, [channel.id, channelUsers.data, channelVisit, channelVisitedAt, readMutation])

  useEffect(() => {
    if (!deferredSearch) messageEnd.current?.scrollIntoView({ block: 'end' })
  }, [deferredSearch, messages.data])

  const grouped = useMemo(() => {
    const result: Array<{ type: 'day'; label: string; key: string } | { type: 'message'; message: Message; key: string; compact: boolean }> = []
    let previousDay = ''
    let previousSender = ''
    let previousTime = 0
    messages.data?.forEach((message, index) => {
      const day = new Date(message.timestamp).toDateString()
      if (day !== previousDay) {
        result.push({ type: 'day', label: formatDay(message.timestamp), key: `day-${day}` })
        previousDay = day
        previousSender = ''
      }
      const sender = String(message.sender_uuid || message.sender_nick || 'unknown')
      const timestamp = new Date(message.timestamp).getTime()
      const compact = sender === previousSender && timestamp - previousTime < 5 * 60_000
      result.push({ type: 'message', message, key: `${message.timestamp}-${sender}-${index}`, compact })
      previousSender = sender
      previousTime = timestamp
    })
    return result
  }, [messages.data])

  const senderName = (message: Message) => users.find((user) => user.id === message.sender_uuid)?.name ?? message.sender_nick ?? 'IRC user'
  const submit = () => {
    const content = draft.trim()
    if (!content || connection !== 'connected') return
    if (sendMessage(channel.id, content)) setDraft(draftKey, '')
  }
  const typingNames = typingIDs.filter((id) => id !== currentUser.id).map((id) => users.find((user) => user.id === id)?.name ?? 'Someone')

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-white">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 px-4 sm:px-5">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMobileSidebarOpen(true)}><Menu className="size-5" /></Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {channel.type === 'normal' ? <Hash className="size-4.5 text-slate-400" /> : <AtSign className="size-4.5 text-slate-400" />}
            <h1 className="truncate text-[15px] font-bold text-slate-950">{channel.name}</h1>
            {!channel.is_public && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-500">Private</span>}
          </div>
          <p className="mt-0.5 hidden truncate text-xs text-slate-500 sm:block">{channel.type === 'dm' ? 'Direct conversation' : `Team conversation in ${organization.name}`}</p>
        </div>
        {searchOpen ? (
          <label className="relative hidden w-64 sm:block">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search this channel" className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-9 text-sm outline-none focus:border-brand-400 focus:ring-3 focus:ring-brand-100" />
            <button onClick={() => { setSearch(''); setSearchOpen(false) }} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"><X className="size-4" /></button>
          </label>
        ) : <Button variant="ghost" size="icon" onClick={() => setSearchOpen(true)}><Search className="size-5" /></Button>}
        <Button variant="ghost" size="icon"><Star className="size-5" /></Button>
        <Button variant="ghost" size="icon" onClick={() => setDetailsOpen(true)}><Info className="size-5" /></Button>
      </header>

      <div className="relative min-h-0 flex-1">
        <div className="scrollbar-thin absolute inset-0 overflow-y-auto">
          {connection !== 'connected' && (
            <div className="sticky top-0 z-10 flex items-center justify-center gap-2 border-b border-amber-200 bg-amber-50/95 px-3 py-2 text-xs font-medium text-amber-800 backdrop-blur"><WifiOff className="size-3.5" />{connection === 'connecting' ? 'Connecting to live messages…' : 'Offline — showing cached messages'}</div>
          )}
          {messages.isLoading ? <MessageSkeleton /> : messages.isError ? (
            <div className="flex h-full min-h-80 items-center justify-center p-8 text-center"><div><WifiOff className="mx-auto size-8 text-slate-300" /><p className="mt-3 font-semibold text-slate-700">Messages are unavailable</p><p className="mt-1 text-sm text-slate-500">VictoriaLogs could not be reached and no cached history was found.</p></div></div>
          ) : grouped.length === 0 ? (
            <div className="flex min-h-full items-end p-6 sm:p-10"><div><div className="flex size-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500"><Hash className="size-7" /></div><h2 className="mt-4 text-2xl font-bold text-slate-950">Welcome to #{channel.name}</h2><p className="mt-2 max-w-lg text-sm leading-6 text-slate-500">This is the beginning of the conversation. Send a message to get things moving.</p></div></div>
          ) : (
            <div className="py-5">
              {grouped.map((entry) => entry.type === 'day' ? (
                <div key={entry.key} className="my-5 flex items-center gap-3 px-5"><div className="h-px flex-1 bg-slate-200" /><span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-600 shadow-sm">{entry.label}</span><div className="h-px flex-1 bg-slate-200" /></div>
              ) : <MessageRow key={entry.key} message={entry.message} compact={entry.compact} sender={senderName(entry.message)} />)}
              <div ref={messageEnd} />
            </div>
          )}
        </div>
      </div>

      <footer className="shrink-0 px-3 pb-3 sm:px-5 sm:pb-5">
        {typingNames.length > 0 && <div className="mb-1.5 flex h-5 items-center gap-2 px-2 text-xs text-slate-500"><span className="flex gap-0.5"><i className="typing-dot size-1 rounded-full bg-brand-500" /><i className="typing-dot size-1 rounded-full bg-brand-500" /><i className="typing-dot size-1 rounded-full bg-brand-500" /></span>{typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing</div>}
        <div className="rounded-xl border border-slate-300 bg-white shadow-sm transition focus-within:border-brand-400 focus-within:ring-4 focus-within:ring-brand-100/70">
          <textarea value={draft} onChange={(event) => setDraft(draftKey, event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit() } }} rows={2} placeholder={connection === 'connected' ? `Message #${channel.name}` : 'Reconnect to send messages'} className="block max-h-40 min-h-14 w-full resize-none rounded-t-xl bg-transparent px-4 py-3 text-sm leading-6 text-slate-800 outline-none placeholder:text-slate-400" />
          <div className="flex items-center border-t border-slate-100 px-2 py-1.5">
            <Button variant="ghost" size="icon" className="size-8"><PlusIcon /></Button>
            <Button variant="ghost" size="icon" className="size-8"><Paperclip className="size-4" /></Button>
            <Button variant="ghost" size="icon" className="size-8"><Smile className="size-4" /></Button>
            <span className="flex-1" />
            <span className="mr-2 hidden text-[11px] text-slate-400 sm:inline">Enter to send · Shift + Enter for new line</span>
            <Button size="icon" className="size-8" disabled={!draft.trim() || connection !== 'connected'} onClick={submit}><Send className="size-4" /></Button>
          </div>
        </div>
      </footer>
    </section>
  )
}

function PlusIcon() { return <span className="text-lg leading-none">+</span> }

function MessageRow({ message, compact, sender }: { message: Message; compact: boolean; sender: string }) {
  return (
    <article className={`group flex gap-3 px-4 hover:bg-slate-50 sm:px-6 ${compact ? 'py-1' : 'pt-3 pb-1'}`}>
      <div className="w-10 shrink-0">{compact ? <span className="hidden pt-1 text-[10px] text-slate-400 group-hover:block">{formatTime(message.timestamp)}</span> : <Avatar name={sender} className="size-10 rounded-xl" />}</div>
      <div className="min-w-0 flex-1">
        {!compact && <div className="mb-0.5 flex items-baseline gap-2"><span className="text-sm font-bold text-slate-900">{sender}</span><time className="text-[11px] text-slate-400">{formatTime(message.timestamp)}</time>{message.pending && <span className="text-[10px] text-slate-400">sending…</span>}</div>}
        <p className={`whitespace-pre-wrap break-words text-[14px] leading-[1.55] ${message.is_action ? 'italic text-slate-600' : 'text-slate-700'}`}>{message.message}</p>
      </div>
      <div className="mt-0.5 hidden h-8 items-center rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm group-hover:flex"><button className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Smile className="size-3.5" /></button><button className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><MessageCircleIcon /></button></div>
    </article>
  )
}

function MessageCircleIcon() { return <span className="text-xs font-bold">↩</span> }

function MessageSkeleton() {
  return <div className="space-y-6 p-6">{[0, 1, 2, 3, 4].map((item) => <div key={item} className="flex animate-pulse gap-3"><div className="size-10 rounded-xl bg-slate-100" /><div className="flex-1"><div className="h-3 w-32 rounded bg-slate-100" /><div className="mt-3 h-3 max-w-xl rounded bg-slate-100" /><div className="mt-2 h-3 max-w-md rounded bg-slate-100" /></div></div>)}</div>
}
