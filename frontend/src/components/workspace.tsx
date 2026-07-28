import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react'
import { useCallback, useEffect } from 'react'
import { useChannels, useMemberships, useOrganizations, useUsers, queryKeys } from '../hooks/use-workspace'
import { useRealtime } from '../hooks/use-realtime'
import { cacheLiveMessage } from '../lib/message-history'
import { useUIStore } from '../store/ui-store'
import type { Message, RealtimeEvent } from '../types'
import { ChannelSidebar } from './channel-sidebar'
import { ChatPanel } from './chat-panel'
import { DetailsPanel } from './details-panel'
import { EmptyChannel } from './empty-channel'
import { Button } from './ui/button'
import { WorkspaceRail } from './workspace-rail'

export function Workspace({ organizationID, userID, onLogout }: { organizationID: number; userID: number; onLogout: () => void }) {
  const queryClient = useQueryClient()
  const organizations = useOrganizations()
  const users = useUsers()
  const memberships = useMemberships(organizationID)
  const channels = useChannels(organizationID)
  const selectedChannelID = useUIStore((state) => state.channelID)
  const clearSession = useUIStore((state) => state.clearSession)
  const setPresence = useUIStore((state) => state.setPresence)
  const organization = organizations.data?.find((item) => item.id === organizationID)
  const currentUser = users.data?.find((item) => item.id === userID)
  const membership = memberships.data?.find((item) => item.user_id === userID)
  const selectedChannel = channels.data?.find((item) => item.id === selectedChannelID)

  useEffect(() => {
    if (currentUser) setPresence(currentUser.id, 'online')
  }, [currentUser, setPresence])

  const onRealtimeEvent = useCallback((event: RealtimeEvent) => {
    if ((event.type !== 'message' && event.type !== 'message_sent') || !event.channel_id || !event.content) return
    const senderUser = users.data?.find((user) => user.id === event.user_id)
    const incoming: Message = {
      timestamp: event.at || new Date().toISOString(),
      org_id: organizationID,
      channel_id: event.channel_id,
      sender_uuid: event.user_id,
      sender_nick: event.sender || senderUser?.name || 'IRC user',
      message: event.content,
      is_action: false,
    }
    queryClient.setQueryData<Message[]>(queryKeys.messages(organizationID, event.channel_id, ''), (current = []) => {
      const duplicate = current.some((message) => message.timestamp === incoming.timestamp && message.message === incoming.message && (message.sender_uuid || message.sender_nick) === (incoming.sender_uuid || incoming.sender_nick))
      const next = duplicate ? current : [...current, incoming]
	  cacheLiveMessage(organizationID, event.channel_id!, incoming).catch(() => undefined)
      return next
    })
  }, [organizationID, queryClient, users.data])

  const realtime = useRealtime(organizationID, userID, onRealtimeEvent)
  const loading = organizations.isLoading || users.isLoading || memberships.isLoading || channels.isLoading
  if (loading) return <div className="flex h-full items-center justify-center bg-slate-950 text-white"><LoaderCircle className="size-6 animate-spin text-brand-400" /></div>
	if (organizations.isError || users.isError || memberships.isError || channels.isError) {
	return <div className="soft-grid flex h-full items-center justify-center bg-slate-50 p-8 text-center"><div className="max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-xl"><AlertTriangle className="mx-auto size-9 text-amber-500" /><h1 className="mt-4 text-lg font-bold text-slate-900">Could not load this workspace</h1><p className="mt-2 text-sm leading-6 text-slate-500">The workspace API returned an error. Your session is still active.</p><Button className="mt-5" onClick={() => { void organizations.refetch(); void users.refetch(); void memberships.refetch(); void channels.refetch() }}><RotateCcw className="size-4" /> Retry</Button></div></div>
	}
  if (!organization || !currentUser || !membership) {
    return <div className="soft-grid flex h-full items-center justify-center bg-slate-50 p-8 text-center"><div className="max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-xl"><AlertTriangle className="mx-auto size-9 text-amber-500" /><h1 className="mt-4 text-lg font-bold text-slate-900">Session no longer available</h1><p className="mt-2 text-sm leading-6 text-slate-500">The organization, user, or membership was removed. Choose another workspace session.</p><Button className="mt-5" onClick={clearSession}>Choose session</Button></div></div>
  }

  return (
    <main className="flex h-full min-w-0 bg-white">
      <WorkspaceRail organizations={organizations.data ?? []} activeOrganization={organization} user={currentUser} onLogout={onLogout} />
      <ChannelSidebar organization={organization} channels={channels.data ?? []} membership={membership} memberships={memberships.data ?? []} users={users.data ?? []} userID={userID} connection={realtime.status} />
      {selectedChannel ? <ChatPanel organization={organization} channel={selectedChannel} currentUser={currentUser} users={users.data ?? []} connection={realtime.status} sendMessage={realtime.sendMessage} /> : <EmptyChannel />}
      {selectedChannel && <DetailsPanel channel={selectedChannel} users={users.data ?? []} />}
    </main>
  )
}
