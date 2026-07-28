import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronDown, Hash, Info, LoaderCircle, LogOut, MessageSquare, Paperclip, Plus, Search, Send, Server, Smile, UserPlus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, sojuWebsocketURL } from '../lib/api'
import type { SojuMessage, SojuNetwork, SojuSession } from '../types'
import { formatDay, formatTime } from '../lib/utils'
import { markdown } from '../lib/markdown'
import { Avatar } from './ui/avatar'
import { Button } from './ui/button'
import { AddConnectionDialog, EditConnectionDialog } from './network-catalog'
import { ChannelListDialog } from './channel-list-dialog'
import { Dialog, DialogContent } from './ui/dialog'

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

interface ParsedIRCMessage {
  tags: Record<string, string>
  prefix: string
  command: string
  params: string[]
}

function parseIRC(raw: string): ParsedIRCMessage | null {
  let rest = raw.trim()
  const tags: Record<string, string> = {}
  if (rest.startsWith('@')) {
    const end = rest.indexOf(' ')
    if (end < 0) return null
    for (const pair of rest.slice(1, end).split(';')) {
      const [name, value = ''] = pair.split('=', 2)
	  if (!name) continue
      tags[name] = value.replaceAll('\\s', ' ').replaceAll('\\:', ';').replaceAll('\\\\', '\\')
    }
    rest = rest.slice(end + 1)
  }
  let prefix = ''
  if (rest.startsWith(':')) {
    const end = rest.indexOf(' ')
    if (end < 0) return null
    prefix = rest.slice(1, end)
    rest = rest.slice(end + 1)
  }
  const trailingAt = rest.indexOf(' :')
  const head = trailingAt >= 0 ? rest.slice(0, trailingAt) : rest
  const trailing = trailingAt >= 0 ? rest.slice(trailingAt + 2) : null
  const words = head.split(/\s+/).filter(Boolean)
  if (!words[0]) return null
  const command = words.shift()!.toUpperCase()
  if (trailing !== null) words.push(trailing)
  return { tags, prefix, command, params: words }
}

function ircNick(prefix: string) {
  return prefix.split('!', 1)[0] || prefix
}

function escapeIRCText(value: string) {
  return value.replace(/[\r\n\0]/g, ' ')
}

function ircCasefold(value: string) {
  return value.toLowerCase().replaceAll('[', '{').replaceAll(']', '}').replaceAll('\\', '|').replaceAll('^', '~')
}

function sameIRCTarget(left: string, right: string) {
  return ircCasefold(left) === ircCasefold(right)
}

function mergeIRCTargets(current: string[], incoming: Iterable<string>) {
  const merged: string[] = []
  for (const candidate of [...current, ...incoming]) {
    if (!merged.some((existing) => sameIRCTarget(existing, candidate))) merged.push(candidate)
  }
  return merged.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base' }))
}

function messageIdentity(message: SojuMessage) {
  const timestamp = Date.parse(message.timestamp)
  return [message.network_id, message.target, message.command, message.sender ?? '', message.text ?? '', Number.isNaN(timestamp) ? message.timestamp : timestamp].join('\u0000')
}

function sameMessage(left: SojuMessage, right: SojuMessage) {
  return left.raw === right.raw || messageIdentity(left) === messageIdentity(right)
}

function mergeLiveMessage(current: SojuMessage[], incoming: SojuMessage) {
  if (current.some((item) => sameMessage(item, incoming))) return current
  const incomingTime = Date.parse(incoming.timestamp)
  const pendingIndex = current.findIndex((item) => item.command === 'PRIVMSG' && incoming.command === 'PRIVMSG' && item.network_id === incoming.network_id && item.target === incoming.target && item.sender === incoming.sender && item.text === incoming.text && item.raw.startsWith(`:${item.sender} PRIVMSG `) && Math.abs(Date.parse(item.timestamp) - incomingTime) < 30_000)
  if (pendingIndex < 0) return [...current, incoming]
  const next = [...current]
  next[pendingIndex] = incoming
  return next
}

export function SojuWorkspace({ session, onLogout }: { session: SojuSession; onLogout: () => void }) {
  const [networkID, setNetworkID] = useState(session.networks[0]?.id ?? 0)
  const [target, setTarget] = useState('')
  const [targets, setTargets] = useState<string[]>([])
  const [live, setLive] = useState<SojuMessage[]>([])
  const [backfill, setBackfill] = useState<SojuMessage[]>([])
  const [pendingScrollID, setPendingScrollID] = useState('')
  const [highlightedMessageID, setHighlightedMessageID] = useState('')
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [targetFilter, setTargetFilter] = useState('')
  const [status, setStatus] = useState<ConnectionStatus>('disconnected')
  const [selfNick, setSelfNick] = useState(session.networks[0]?.nickname || session.user.nick)
  const [addConnectionOpen, setAddConnectionOpen] = useState(false)
  const [managingConnection, setManagingConnection] = useState<SojuNetwork | null>(null)
  const [channelListOpen, setChannelListOpen] = useState(false)
  const [dmDialogOpen, setDMDialogOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [detailsWidth, setDetailsWidth] = useState(310)
  const [detailsResizing, setDetailsResizing] = useState(false)
  const [memberFilter, setMemberFilter] = useState('')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteNick, setInviteNick] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [membersByTarget, setMembersByTarget] = useState<Record<string, string[]>>({})
  const [topicsByTarget, setTopicsByTarget] = useState<Record<string, string>>({})
  const [motdLines, setMotdLines] = useState<string[]>([])
  const [motdExpanded, setMotdExpanded] = useState(false)
  const [motdOverflow, setMotdOverflow] = useState(false)
  const [namesLoadingTarget, setNamesLoadingTarget] = useState<string | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const membersByTargetRef = useRef<Record<string, string[]>>({})
  const selfNickRef = useRef(selfNick)
  const searchResultsRef = useRef<HTMLDivElement>(null)
  const messageElementsRef = useRef(new Map<string, HTMLDivElement>())
  const motdRef = useRef<HTMLParagraphElement>(null)
  const targetsRef = useRef<string[]>([])
  const targetsNetworkRef = useRef(0)
  const connections = useQuery({ queryKey: ['soju-connections'], queryFn: api.connections, initialData: session.networks })
  const storedConversations = useQuery({ queryKey: ['soju-conversations', networkID], queryFn: () => api.conversations(networkID), enabled: networkID > 0, retry: 1 })
  const activeNetworks = connections.data ?? session.networks
  const network = activeNetworks.find((candidate) => candidate.id === networkID)
  const upload = useMutation({ mutationFn: api.upload, onSuccess: ({ url }) => { const absoluteURL = new URL(url, window.location.origin).toString(); setDraft((current) => current ? `${current} ${absoluteURL}` : absoluteURL) } })

  const readClosedTargets = (id: number) => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(`tacla:closed-targets:${session.user.username}:${id}`) || '[]') as unknown
      return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  }
  const isTargetClosed = (id: number, candidate: string) => readClosedTargets(id).some((item) => sameIRCTarget(item, candidate))
  const markTargetClosed = (id: number, candidate: string, closed: boolean) => {
    if (id <= 0) return
    const current = readClosedTargets(id)
    const next = closed ? mergeIRCTargets(current, [candidate]) : current.filter((item) => !sameIRCTarget(item, candidate))
    try {
      window.localStorage.setItem(`tacla:closed-targets:${session.user.username}:${id}`, JSON.stringify(next))
    } catch {
      // Closing a conversation still works for this session without storage.
    }
  }

  useEffect(() => { membersByTargetRef.current = membersByTarget }, [membersByTarget])
  useEffect(() => { selfNickRef.current = selfNick }, [selfNick])
  useEffect(() => { targetsRef.current = targets }, [targets])
  useEffect(() => {
    if (networkID <= 0 || targetsNetworkRef.current !== networkID) return
    try {
      window.localStorage.setItem(`tacla:targets:${session.user.username}:${networkID}`, JSON.stringify(targets.filter((item) => item !== '#*')))
    } catch {
      // Conversation persistence is best-effort when browser storage is unavailable.
    }
  }, [networkID, session.user.username, targets])

  useEffect(() => {
    if (motdExpanded) return
    const frame = window.requestAnimationFrame(() => {
      const element = motdRef.current
      setMotdOverflow(Boolean(element && element.scrollHeight > element.clientHeight + 1))
    })
    return () => window.cancelAnimationFrame(frame)
  }, [detailsWidth, motdExpanded, motdLines, target])

  useEffect(() => {
    if (!detailsResizing) return
    const resize = (event: PointerEvent) => setDetailsWidth(Math.min(560, Math.max(260, window.innerWidth - event.clientX)))
    const stop = () => setDetailsResizing(false)
    window.addEventListener('pointermove', resize)
    window.addEventListener('pointerup', stop, { once: true })
    window.addEventListener('pointercancel', stop, { once: true })
    return () => {
      window.removeEventListener('pointermove', resize)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
  }, [detailsResizing])

  useEffect(() => {
    if (!network) setNetworkID(activeNetworks[0]?.id ?? 0)
  }, [activeNetworks, network])

  const history = useQuery({
    queryKey: ['soju-messages', networkID, target],
    queryFn: () => api.sojuMessages(networkID, target === '#*' ? '*' : target || undefined),
    enabled: networkID > 0,
    retry: 1,
  })

  const searchResults = useQuery({
    queryKey: ['soju-message-search', networkID, target, search.trim()],
    queryFn: () => api.sojuMessages(networkID, target === '#*' ? '*' : target || undefined, search.trim()),
    enabled: networkID > 0 && search.trim().length > 0,
    retry: 1,
  })

  useEffect(() => {
    const panel = searchResultsRef.current
    if (panel && searchResults.data) panel.scrollTop = panel.scrollHeight
  }, [searchResults.data])

  useEffect(() => { setBackfill([]) }, [networkID, target])

  useEffect(() => {
    const discovered = new Set<string>()
    for (const message of [...(history.data ?? []), ...live]) {
      if (message.network_id === networkID && message.target && message.target !== '*' && message.target !== '#*' && !isTargetClosed(networkID, message.target)) discovered.add(message.target)
    }
    setTargets((current) => {
      const next = mergeIRCTargets(current, discovered)
      targetsRef.current = next
      return next
    })
  }, [history.data, live, networkID])

  useEffect(() => {
    if (!storedConversations.data) return
    setTargets((current) => {
      const next = mergeIRCTargets(current, storedConversations.data.filter((candidate) => !isTargetClosed(networkID, candidate)))
      targetsRef.current = next
      return next
    })
  }, [networkID, storedConversations.data])

  useEffect(() => {
    if (!target) setTarget('#*')
    if (target !== '#*') {
      const canonical = targets.find((candidate) => sameIRCTarget(candidate, target))
      if (!canonical) setTarget('#*')
      else if (canonical !== target) setTarget(canonical)
    }
  }, [target, targets])

  useEffect(() => {
    const desiredNick = network?.nickname || session.user.nick
    selfNickRef.current = desiredNick
    setSelfNick(desiredNick)
    let storedTargets: string[] = []
    if (network) {
      try {
        const stored = JSON.parse(window.localStorage.getItem(`tacla:targets:${session.user.username}:${network.id}`) || '[]') as unknown
        if (Array.isArray(stored)) storedTargets = stored.filter((item): item is string => typeof item === 'string' && item.length > 0 && item !== '#*')
      } catch {
        // Ignore corrupt or unavailable browser storage and use Soju's channels.
      }
    }
    const initialTargets = mergeIRCTargets([], [...(network?.channels ?? []), ...storedTargets].filter((candidate) => !isTargetClosed(network?.id ?? 0, candidate)))
    targetsNetworkRef.current = network?.id ?? 0
    targetsRef.current = initialTargets
    setTargets(initialTargets)
    setLive([])
    setMembersByTarget({})
    setTopicsByTarget({})
    membersByTargetRef.current = {}
    setMotdLines([])
    setMotdExpanded(false)
    setMotdOverflow(false)
    setNamesLoadingTarget(null)
    setTarget('#*')
    if (!network) return
    let cancelled = false
    let retry = 0
    let retryTimer: number | undefined

    const connect = () => {
      if (cancelled) return
      setStatus('connecting')
      const socket = new WebSocket(sojuWebsocketURL(), 'text.ircv3.net')
      socketRef.current = socket
      socket.onopen = () => {
        retry = 0
        socket.send(`BOUNCER BIND ${network.id}`)
        socket.send(`NICK ${escapeIRCText(desiredNick)}`)
        socket.send(`USER ${escapeIRCText(session.user.username)} 0 * :${escapeIRCText(session.user.nick)}`)
      }
      socket.onmessage = (event) => {
        const message = parseIRC(String(event.data))
        if (!message) return
		const addMembershipEvent = (eventTarget: string, command: string, sender: string, text: string) => {
		  const incoming: SojuMessage = { network_id: network.id, network: network.name, target: eventTarget, timestamp: message.tags.time || new Date().toISOString(), command, sender, text, raw: `${String(event.data)} [${eventTarget}]` }
		  setLive((current) => mergeLiveMessage(current, incoming))
		}
		const rememberTarget = (candidate: string) => {
		  markTargetClosed(network.id, candidate, false)
		  const existing = targetsRef.current.find((item) => sameIRCTarget(item, candidate))
		  if (existing) return existing
		  const next = mergeIRCTargets(targetsRef.current, [candidate])
		  targetsRef.current = next
		  setTargets(next)
		  return candidate
		}
		const forgetTarget = (candidate: string) => {
		  const next = targetsRef.current.filter((item) => !sameIRCTarget(item, candidate))
		  targetsRef.current = next
		  setTargets(next)
		}
        if (message.command === 'PING') {
          socket.send(`PONG :${message.params.at(-1) ?? ''}`)
          return
        }
        if (message.command === '001') {
		  const confirmedNick = message.params[0] || desiredNick
		  selfNickRef.current = confirmedNick
		  setSelfNick(confirmedNick)
		  setStatus('connected')
		  socket.send('MOTD')
		  for (const channel of network.channels ?? []) socket.send(`JOIN ${escapeIRCText(channel)}`)
		}
		if (message.command === '375') setMotdLines([])
		if (message.command === '372' && message.params.length > 0) {
		  const line = message.params.at(-1)!.replace(/^\s*-\s?/, '')
		  setMotdLines((current) => [...current, line])
		}
		if (message.command === '332' && message.params.length >= 3) {
		  const channel = message.params.at(-2)!
		  setTopicsByTarget((current) => ({ ...current, [channel]: message.params.at(-1)! }))
		  return
		}
		if (message.command === '331' && message.params.length >= 2) {
		  const channel = message.params.at(-2)!
		  setTopicsByTarget((current) => ({ ...current, [channel]: '' }))
		  return
		}
		if (message.command === 'TOPIC' && message.params.length >= 2) {
		  setTopicsByTarget((current) => ({ ...current, [message.params[0]!]: message.params[1]! }))
		  return
		}
        if (message.command === 'JOIN' && message.params[0]) {
		  const joinedTarget = rememberTarget(message.params[0])
		  const joinedNick = ircNick(message.prefix)
		  setMembersByTarget((current) => ({ ...current, [joinedTarget]: [...new Set([...(current[joinedTarget] ?? []), joinedNick])].sort() }))
		  addMembershipEvent(joinedTarget, 'JOIN', joinedNick, `${joinedNick} joined ${joinedTarget}`)
        }
		if (message.command === '353' && message.params.length >= 4) {
		  const channel = message.params.at(-2)!
		  const names = message.params.at(-1)!.split(/\s+/).map((name) => name.replace(/^[~&@%+]+/, '')).filter(Boolean)
		  setMembersByTarget((current) => ({ ...current, [channel]: [...new Set([...(current[channel] ?? []), ...names])].sort() }))
		  return
		}
		if (message.command === '366' && message.params.length >= 2) {
		  const channel = message.params.at(-2)!
		  setNamesLoadingTarget((current) => current === channel ? null : current)
		  return
		}
		if (message.command === 'PART' && message.params[0]) {
		  const channel = message.params[0]
		  const nick = ircNick(message.prefix)
		  setMembersByTarget((current) => ({ ...current, [channel]: (current[channel] ?? []).filter((member) => member !== nick) }))
		  const reason = message.params[1] ? ` — ${message.params[1]}` : ''
		  addMembershipEvent(channel, 'PART', nick, `${nick} left ${channel}${reason}`)
		  if (sameIRCTarget(nick, selfNickRef.current)) forgetTarget(channel)
		}
		if (message.command === 'KICK' && message.params.length >= 2) {
		  const [channel, kicked] = message.params
		  setMembersByTarget((current) => ({ ...current, [channel!]: (current[channel!] ?? []).filter((member) => member !== kicked) }))
		  const actor = ircNick(message.prefix)
		  const reason = message.params[2] ? ` — ${message.params[2]}` : ''
		  addMembershipEvent(channel!, 'KICK', actor, `${kicked} was removed from ${channel} by ${actor}${reason}`)
		  if (kicked && sameIRCTarget(kicked, selfNickRef.current)) forgetTarget(channel!)
		}
		if (message.command === 'QUIT') {
		  const nick = ircNick(message.prefix)
		  const reason = message.params[0] ? ` — ${message.params[0]}` : ''
		  for (const [channel, members] of Object.entries(membersByTargetRef.current)) {
			if (members.includes(nick)) addMembershipEvent(channel, 'QUIT', nick, `${nick} left IRC${reason}`)
		  }
		  setMembersByTarget((current) => Object.fromEntries(Object.entries(current).map(([channel, members]) => [channel, members.filter((member) => member !== nick)])))
		}
		if (message.command === 'NICK' && message.params[0]) {
		  const previous = ircNick(message.prefix)
		  const next = message.params[0]
		  if (sameIRCTarget(previous, selfNickRef.current)) {
			selfNickRef.current = next
			setSelfNick(next)
		  }
		  for (const [channel, members] of Object.entries(membersByTargetRef.current)) {
			if (members.includes(previous)) addMembershipEvent(channel, 'NICK', previous, `${previous} is now known as ${next}`)
		  }
		  setMembersByTarget((current) => Object.fromEntries(Object.entries(current).map(([channel, members]) => [channel, members.map((member) => member === previous ? next : member)])))
		}
		if (message.command === 'MODE' && message.params.length >= 2 && message.params[0]?.startsWith('#')) {
		  const channel = message.params[0]
		  const modes = message.params[1]!
		  if (modes.includes('b')) {
			const actor = ircNick(message.prefix) || network.name
			const mask = message.params[2] || 'a mask'
			const adding = modes.lastIndexOf('+') > modes.lastIndexOf('-')
			addMembershipEvent(channel, adding ? 'BAN' : 'UNBAN', actor, adding ? `${actor} banned ${mask}` : `${actor} removed the ban on ${mask}`)
			return
		  }
		}
        if ((message.command === 'PRIVMSG' || message.command === 'NOTICE') && message.params.length >= 2) {
          const sender = ircNick(message.prefix)
		  const recipient = message.params[0]!
		  const serverNotice = message.command === 'NOTICE' && !message.prefix.includes('!')
		  const rawDestination = serverNotice ? '#*' : sameIRCTarget(recipient, selfNickRef.current) ? sender : recipient
		  const destination = rawDestination === '#*' ? rawDestination : rememberTarget(rawDestination)
          const incoming: SojuMessage = {
            network_id: network.id,
            network: network.name,
            target: destination,
            timestamp: message.tags.time || new Date().toISOString(),
            command: message.command,
            sender,
			text: message.params[1]!,
            raw: String(event.data),
          }
		  setLive((current) => mergeLiveMessage(current, incoming))
		  return
        }
		if (message.command !== 'CAP' && message.command !== 'BOUNCER' && message.command !== 'JOIN') {
		  const incoming: SojuMessage = { network_id: network.id, network: network.name, target: '#*', timestamp: message.tags.time || new Date().toISOString(), command: message.command, sender: ircNick(message.prefix) || network.name, text: message.params.at(-1) || String(event.data), raw: String(event.data) }
		  setLive((current) => current.some((item) => sameMessage(item, incoming)) ? current : [...current, incoming])
		}
      }
      socket.onclose = () => {
        if (cancelled) return
        setStatus('disconnected')
        retry += 1
        retryTimer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** retry))
      }
      socket.onerror = () => socket.close()
    }
    connect()
    return () => {
      cancelled = true
      if (retryTimer) window.clearTimeout(retryTimer)
      socketRef.current?.close(1000, 'Network changed')
      socketRef.current = null
      setStatus('disconnected')
    }
  }, [network?.id, network?.name, network?.nickname, session.user.nick, session.user.username])

  useEffect(() => {
	const socket = socketRef.current
	let timeout: number | undefined
	if (status === 'connected' && target.startsWith('#') && target !== '#*' && socket?.readyState === WebSocket.OPEN) {
	  setNamesLoadingTarget(target)
	  socket.send(`NAMES ${escapeIRCText(target)}`)
	  socket.send(`TOPIC ${escapeIRCText(target)}`)
	  timeout = window.setTimeout(() => setNamesLoadingTarget((current) => current === target ? null : current), 15_000)
	} else {
	  setNamesLoadingTarget(null)
	}
	return () => { if (timeout) window.clearTimeout(timeout) }
  }, [networkID, status, target])

  const messages = useMemo(() => [...backfill, ...(history.data ?? []), ...live]
    .filter((message) => message.network_id === networkID && (!target || sameIRCTarget(message.target, target) || (target === '#*' && message.target === '*')))
    .filter((message, index, all) => all.findIndex((candidate) => sameMessage(candidate, message)) === index)
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp)), [backfill, history.data, live, networkID, target])

  useEffect(() => {
	if (!pendingScrollID) return
	const frame = window.requestAnimationFrame(() => {
	  const element = messageElementsRef.current.get(pendingScrollID)
	  if (!element) return
	  element.scrollIntoView({ behavior: 'smooth', block: 'center' })
	  setHighlightedMessageID(pendingScrollID)
	  setPendingScrollID('')
	  window.setTimeout(() => setHighlightedMessageID(''), 1800)
	})
	return () => window.cancelAnimationFrame(frame)
  }, [messages, pendingScrollID])

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [messages])

  const send = () => {
    const text = draft.trim()
    const socket = socketRef.current
    if (!text || !target || target === '#*' || !socket || socket.readyState !== WebSocket.OPEN || status !== 'connected') return
    socket.send(`PRIVMSG ${target} :${escapeIRCText(text)}`)
    setLive((current) => [...current, {
      network_id: networkID,
      network: network?.name ?? '',
      target,
      timestamp: new Date().toISOString(),
      command: 'PRIVMSG',
      sender: selfNick,
      text,
      raw: `:${selfNick} PRIVMSG ${target} :${text}`,
    }])
    setDraft('')
  }

  const joinChannel = (channel: string) => {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN || status !== 'connected') return
    const safeChannel = escapeIRCText(channel)
    markTargetClosed(networkID, safeChannel, false)
    socket.send(`JOIN ${safeChannel}`)
    const existing = targetsRef.current.find((item) => sameIRCTarget(item, safeChannel))
    const canonical = existing || safeChannel
    const next = mergeIRCTargets(targetsRef.current, [canonical])
    targetsRef.current = next
    setTargets(next)
    setTarget(canonical)
  }

  const openDirectMessage = (nick: string) => {
    markTargetClosed(networkID, nick, false)
    const existing = targetsRef.current.find((item) => sameIRCTarget(item, nick))
    const canonical = existing || nick
    const next = mergeIRCTargets(targetsRef.current, [canonical])
    targetsRef.current = next
    setTargets(next)
    setTarget(canonical)
  }

  const openDirectMessageDialog = () => {
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) {
      for (const channel of targetsRef.current.filter((item) => item.startsWith('#') && item !== '#*')) socket.send(`NAMES ${escapeIRCText(channel)}`)
    }
    setDMDialogOpen(true)
  }

  const leaveConversation = () => {
    if (!target || target === '#*') return
    if (target.startsWith('#')) {
      const socket = socketRef.current
      if (socket?.readyState === WebSocket.OPEN) socket.send(`PART ${escapeIRCText(target)}`)
    }
    markTargetClosed(networkID, target, true)
    const next = targetsRef.current.filter((item) => !sameIRCTarget(item, target))
    targetsRef.current = next
    setTargets(next)
    setInviteOpen(false)
    setTarget('#*')
  }

  const revealSearchResult = async (result: SojuMessage) => {
	const id = messageIdentity(result)
	if (!messages.some((message) => sameMessage(message, result))) {
	  const timestamp = Date.parse(result.timestamp)
	  const before = Number.isNaN(timestamp) ? result.timestamp : new Date(timestamp + 1).toISOString()
	  let older: SojuMessage[] = []
	  try {
		older = await api.sojuMessages(networkID, target === '#*' ? '*' : target || undefined, undefined, before)
	  } catch {
		// The selected result is still enough to reveal the match if context loading fails.
	  }
	  setBackfill((current) => [...current, ...older, result].filter((message, index, all) => all.findIndex((candidate) => sameMessage(candidate, message)) === index))
	}
	setSearch('')
	setPendingScrollID(id)
  }

  const detailMembers = useMemo(() => {
	const members = target.startsWith('#') ? (membersByTarget[target] ?? []) : target && target !== '#*' ? [target, selfNick] : []
	return [...new Set(members)].filter((member) => member.toLowerCase().includes(memberFilter.toLowerCase())).sort((left, right) => left.localeCompare(right))
  }, [memberFilter, membersByTarget, selfNick, target])

  const directMessageCandidates = useMemo(() => {
    const candidates = new Map<string, { nick: string; channels: string[] }>()
    for (const [channel, members] of Object.entries(membersByTarget)) {
      if (!channel.startsWith('#')) continue
      for (const nick of members) {
        if (sameIRCTarget(nick, selfNick)) continue
        const key = ircCasefold(nick)
        const candidate = candidates.get(key) ?? { nick, channels: [] }
        if (!candidate.channels.some((item) => sameIRCTarget(item, channel))) candidate.channels.push(channel)
        candidates.set(key, candidate)
      }
    }
    return [...candidates.values()].sort((left, right) => left.nick.localeCompare(right.nick, undefined, { sensitivity: 'base' }))
  }, [membersByTarget, selfNick])

  const headerSubtitle = target === '#*'
    ? network?.address
    : target.startsWith('#')
      ? topicsByTarget[target] || 'No topic set'
      : target
        ? `Direct message with ${target}`
        : network?.address

  const inviteUser = () => {
	const nick = escapeIRCText(inviteNick.trim())
	const socket = socketRef.current
	if (!nick || !target.startsWith('#') || target === '#*' || socket?.readyState !== WebSocket.OPEN) return
	socket.send(`PRIVMSG ${nick} :Hey, join me on ${escapeIRCText(target)}`)
	setInviteNick('')
	setInviteOpen(false)
  }

  return <main className={`relative flex h-full min-w-0 bg-white ${detailsResizing ? 'cursor-col-resize select-none' : ''}`}>
    <aside className="flex shrink-0 text-white">
      <div className="flex w-[72px] shrink-0 flex-col items-center border-r border-white/5 bg-slate-950 py-3">
        <div className="mb-4 flex size-11 shrink-0 items-center justify-center rounded-2xl bg-brand-500 shadow-lg shadow-brand-500/20" title="Tacla"><MessageSquare className="size-5" /></div>
        <div className="h-px w-8 bg-white/10" />
        <nav aria-label="IRC networks" className="scrollbar-dark mt-4 flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto px-2">
          {activeNetworks.map((item) => <button key={item.id} type="button" title={`${item.name} · right-click to manage`} aria-label={item.name} aria-current={item.id === networkID ? 'page' : undefined} onClick={() => setNetworkID(item.id)} onContextMenu={(event) => { event.preventDefault(); setManagingConnection(item) }} className={`relative flex size-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold uppercase transition ${item.id === networkID ? 'bg-brand-500 text-white' : 'bg-slate-800 text-slate-300 hover:rounded-lg hover:bg-slate-700'}`}>{item.name.slice(0, 2)}{item.id === networkID && <span className="absolute -left-[15px] h-6 w-1 rounded-r-full bg-brand-400" />}</button>)}
          <button type="button" title="Add connection" aria-label="Add connection" onClick={() => setAddConnectionOpen(true)} className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-700 text-slate-400 transition hover:border-brand-400 hover:text-brand-300"><Plus className="size-4" /></button>
        </nav>
      </div>
      <div className="flex w-[264px] min-w-0 shrink-0 flex-col border-r border-white/5 bg-slate-900">
        <div className="flex h-16 items-center gap-3 border-b border-white/[.07] px-3"><button type="button" disabled={!network} onClick={() => setTarget('#*')} aria-current={target === '#*' ? 'page' : undefined} title="Show network and server messages" className={`min-w-0 flex-1 rounded-lg px-1 py-1 text-left transition hover:bg-white/[.07] disabled:cursor-default ${target === '#*' ? 'bg-white/[.07]' : ''}`}><p className="truncate text-[15px] font-bold">{network?.name ?? 'IRC'}</p><p className="truncate text-xs text-slate-500">{network?.address ?? 'No network selected'}</p></button><span className={`mr-1 size-2 shrink-0 rounded-full ${status === 'connected' ? 'bg-emerald-400' : status === 'connecting' ? 'bg-amber-400' : 'bg-slate-500'}`} title={status} /></div>
        <div className="px-3 py-3"><label className="relative block"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" /><input value={targetFilter} onChange={(event) => setTargetFilter(event.target.value)} placeholder="Filter conversations" className="h-9 w-full rounded-lg border border-white/[.08] bg-slate-950/40 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-brand-400/50" /></label></div>
        <nav className="scrollbar-dark min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <div className="mb-5"><div className="mb-1 flex h-8 items-center px-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><span className="flex-1">Channels</span><button type="button" aria-label="Browse channels" title="Browse channels" disabled={!network} onClick={() => setChannelListOpen(true)} className="rounded p-1 hover:bg-white/10 hover:text-white disabled:opacity-40"><Plus className="size-3.5" /></button></div><div className="space-y-0.5">{targets.filter((item) => item.startsWith('#') && item !== '#*' && item.toLowerCase().includes(targetFilter.toLowerCase())).map((item) => <button key={item} onClick={() => setTarget(item)} className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm transition ${target === item ? 'bg-white/12 font-semibold text-white' : 'text-slate-300 hover:bg-white/[.07] hover:text-white'}`}><Hash className="size-4 opacity-70" /><span className="truncate">{item.replace(/^#/, '')}</span></button>)}</div></div>
          <div><div className="mb-1 flex h-8 items-center px-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><span className="flex-1">Direct messages</span><button type="button" aria-label="Start direct message" title="Start direct message" disabled={!network} onClick={openDirectMessageDialog} className="rounded p-1 hover:bg-white/10 hover:text-white disabled:opacity-40"><Plus className="size-3.5" /></button></div><div className="space-y-0.5">{targets.filter((item) => !item.startsWith('#') && item.toLowerCase().includes(targetFilter.toLowerCase())).map((item) => <button key={item} onClick={() => setTarget(item)} className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm transition ${target === item ? 'bg-white/12 font-semibold text-white' : 'text-slate-300 hover:bg-white/[.07] hover:text-white'}`}><span className="size-2 rounded-full bg-emerald-400/80" /><span className="truncate">{item}</span></button>)}</div></div>
        </nav>
        <div className="border-t border-white/[.07] p-3"><div className="flex items-center gap-3 rounded-xl px-2 py-2"><Avatar name={selfNick} className="size-8 rounded-lg" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{selfNick}</p><p className="truncate text-xs text-slate-500">{session.user.admin ? 'Administrator' : session.user.username}</p></div><Button variant="dark" size="icon" className="size-8" onClick={onLogout}><LogOut className="size-4" /></Button></div></div>
      </div>
    </aside>
    <section className="flex min-w-0 flex-1 flex-col bg-white">
      <header className="flex min-h-16 shrink-0 items-center gap-3 border-b border-slate-200 px-5 py-3"><Hash className="size-4.5 shrink-0 text-slate-400" /><div className="min-w-0 flex-1"><h1 className="truncate text-[15px] font-bold text-slate-950">{target?.replace(/^#/, '') || network?.name}</h1><p className="mt-0.5 whitespace-normal break-words text-xs leading-5 text-slate-500">{headerSubtitle}</p></div><div className="relative w-72 shrink-0"><label className="relative block"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search this conversation" className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-9 text-sm outline-none focus:border-brand-400 focus:ring-3 focus:ring-brand-100" />{search && <button type="button" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"><X className="size-4" /></button>}</label>{search.trim() && <div className="absolute right-0 top-full z-50 mt-2 w-[32rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"><div className="flex items-center border-b border-slate-100 px-4 py-2"><p className="flex-1 text-xs font-bold uppercase tracking-wider text-slate-500">Search results</p><span className="text-xs text-slate-400">{searchResults.data?.length ?? 0}</span></div><div ref={searchResultsRef} className="scrollbar-thin max-h-[35rem] overflow-y-auto overscroll-contain">{searchResults.isLoading ? <div className="flex h-20 items-center justify-center gap-2 text-sm text-slate-500"><LoaderCircle className="size-4 animate-spin text-brand-500" />Searching…</div> : searchResults.data?.length ? searchResults.data.map((result, index) => <button key={`${messageIdentity(result)}-${index}`} type="button" onClick={() => void revealSearchResult(result)} className="flex h-14 w-full items-start gap-3 border-b border-slate-100 px-4 py-2 text-left last:border-b-0 hover:bg-brand-50"><Avatar name={result.sender || 'IRC user'} className="size-8 shrink-0 rounded-lg" /><span className="min-w-0 flex-1"><span className="flex items-baseline gap-2"><strong className="truncate text-xs text-slate-800">{result.sender || 'IRC user'}</strong><time className="shrink-0 text-[10px] text-slate-400">{formatDay(result.timestamp)} · {formatTime(result.timestamp)}</time></span><span className="mt-0.5 block truncate text-xs text-slate-600">{result.text || result.raw}</span></span></button>) : <p className="px-4 py-6 text-center text-sm text-slate-500">No matching messages</p>}</div></div>}</div><Button variant="ghost" size="icon" className="shrink-0" aria-label="Conversation details" onClick={() => setDetailsOpen((open) => !open)}><Info className="size-5" /></Button></header>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto py-5">{activeNetworks.length === 0 ? <div className="flex h-full flex-col items-center justify-center px-6 text-center"><Server className="size-10 text-brand-500" /><h2 className="mt-4 text-lg font-bold text-slate-900">Connect your first IRC network</h2><p className="mt-1 max-w-md text-sm leading-6 text-slate-500">Use the plus button below the network list. Soju will keep the upstream connection alive for you.</p><Button className="mt-5" onClick={() => setAddConnectionOpen(true)}>Add connection</Button></div> : history.isLoading ? <div className="flex h-full items-center justify-center"><LoaderCircle className="size-6 animate-spin text-brand-500" /></div> : messages.length === 0 ? <div className="flex h-full items-center justify-center text-sm text-slate-500">{target ? 'No messages in this conversation.' : 'Waiting for IRC conversations…'}</div> : <MessageList messages={messages} selfNick={selfNick} highlightedMessageID={highlightedMessageID} onOpenDirectMessage={openDirectMessage} onMessageRef={(id, element) => { if (element) messageElementsRef.current.set(id, element); else messageElementsRef.current.delete(id) }} />}<div ref={endRef} /></div>
      <footer className="shrink-0 px-5 pb-5"><div className="relative rounded-xl border border-slate-300 bg-white shadow-sm focus-within:border-brand-400 focus-within:ring-3 focus-within:ring-brand-100"><textarea className="block max-h-40 min-h-14 w-full resize-none rounded-t-xl bg-transparent px-4 py-3 text-sm leading-6 outline-none" rows={2} value={draft} disabled={!target || target === '#*'} placeholder={target === '#*' ? 'Network messages are read-only' : target ? `Message ${target}` : 'Select a conversation'} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() } }} /><div className="flex items-center border-t border-slate-100 px-2 py-1.5"><input ref={fileInputRef} type="file" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) upload.mutate(file); event.currentTarget.value = '' }} /><Button variant="ghost" size="icon" className="size-8" title="Attach a file" disabled={upload.isPending || target === '#*'} onClick={() => fileInputRef.current?.click()}>{upload.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <Paperclip className="size-4" />}</Button><Button variant="ghost" size="icon" className="size-8" title="Add emoji" disabled={target === '#*'} onClick={() => setEmojiOpen((open) => !open)}><Smile className="size-4" /></Button><span className="flex-1" /><span className="mr-2 hidden text-[11px] text-slate-400 sm:inline">Enter to send · Shift + Enter for new line</span><Button size="icon" className="size-8" disabled={!draft.trim() || !target || target === '#*' || status !== 'connected'} onClick={send}><Send className="size-4" /></Button></div>{emojiOpen && <div className="absolute bottom-12 left-10 z-20 grid grid-cols-6 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">{['😀', '😂', '😍', '👍', '🎉', '❤️', '😎', '🤔', '🔥', '👀', '🙏', '🚀'].map((emoji) => <button key={emoji} type="button" className="rounded p-1.5 text-lg hover:bg-slate-100" onClick={() => { setDraft((current) => current + emoji); setEmojiOpen(false) }}>{emoji}</button>)}</div>}</div>{upload.isError && <p className="mt-2 text-xs text-red-600">{upload.error instanceof Error ? upload.error.message : 'Upload failed'}</p>}</footer>
    </section>
    {detailsOpen && namesLoadingTarget === target && <div className="pointer-events-none absolute right-[59px] top-[285px] z-30 hidden w-48 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2.5 text-xs font-medium text-slate-600 shadow-lg backdrop-blur xl:flex"><LoaderCircle className="size-4 animate-spin text-brand-500" />Loading users…</div>}
    {detailsOpen && <>
      <div
        role="separator"
        aria-label="Resize conversation details"
        aria-orientation="vertical"
        tabIndex={0}
        onPointerDown={(event) => { event.preventDefault(); setDetailsResizing(true) }}
        onDoubleClick={() => setDetailsWidth(310)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') setDetailsWidth((width) => Math.min(560, width + 20))
          if (event.key === 'ArrowRight') setDetailsWidth((width) => Math.max(260, width - 20))
        }}
        className={`group hidden w-1.5 shrink-0 touch-none cursor-col-resize bg-slate-200 outline-none transition-colors hover:bg-brand-400 focus:bg-brand-400 xl:block ${detailsResizing ? 'bg-brand-500' : ''}`}
      />
      <aside style={{ width: detailsWidth }} className="hidden shrink-0 flex-col overflow-hidden bg-slate-50/70 xl:flex">
        <header className="flex h-16 items-center border-b border-slate-200 px-5">
          <h2 className="flex-1 text-sm font-bold text-slate-900">Conversation details</h2>
          <Button variant="ghost" size="icon" className="size-8" onClick={() => setDetailsOpen(false)}><X className="size-4" /></Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
          <div className="shrink-0 rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><Hash className="size-6" /></div>
            <h3 className="mt-3 font-bold text-slate-950">{target || network?.name}</h3>
            {target && target !== '#*' && <div className="mt-2 flex justify-center gap-2">{target.startsWith('#') && <Button variant="secondary" size="icon" title="Invite user" onClick={() => setInviteOpen((open) => !open)}><UserPlus className="size-4" /></Button>}<Button variant="secondary" size="icon" title={target.startsWith('#') ? `Leave ${target}` : `Close conversation with ${target}`} aria-label={target.startsWith('#') ? `Leave ${target}` : `Close conversation with ${target}`} className="hover:bg-red-50 hover:text-red-600" onClick={leaveConversation}><X className="size-4" /></Button></div>}
            {inviteOpen && target.startsWith('#') && target !== '#*' && <div className="mt-3 flex gap-2"><input value={inviteNick} onChange={(event) => setInviteNick(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') inviteUser() }} placeholder="Nickname" className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-brand-400" /><Button size="sm" onClick={inviteUser}>Invite</Button></div>}
            {target === '#*' && <p className="mt-1 text-xs text-slate-500">Network and server messages</p>}
            {target && !target.startsWith('#') && <p className="mt-1 text-xs text-slate-500">Direct conversation</p>}
            {motdLines.length > 0 && <div className="mt-3 border-t border-slate-100 pt-3 text-left">
              <div role="button" tabIndex={0} aria-expanded={motdExpanded} title={motdExpanded ? 'Collapse MOTD' : 'Expand MOTD'} onClick={() => setMotdExpanded((expanded) => !expanded)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setMotdExpanded((expanded) => !expanded) } }} className={`group relative rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2.5 outline-none transition duration-150 hover:border-brand-200 hover:bg-white hover:shadow-md hover:shadow-brand-100/60 focus-visible:border-brand-300 focus-visible:ring-2 focus-visible:ring-brand-100 ${motdExpanded ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}>
                <div className="mb-1.5 flex items-center">
                  <span className="flex-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">MOTD</span>
                  {(motdOverflow || motdExpanded) && <ChevronDown className={`size-3.5 text-slate-400 transition-transform duration-200 group-hover:text-brand-500 ${motdExpanded ? 'rotate-180' : ''}`} />}
                </div>
                <p ref={motdRef} className={`whitespace-pre-wrap break-words text-xs leading-5 text-slate-600 ${motdExpanded ? '' : 'max-h-20 overflow-hidden'}`}>{motdLines.join('\n')}</p>
                {motdOverflow && !motdExpanded && <div className="pointer-events-none absolute inset-x-3 bottom-2.5 h-7 bg-gradient-to-t from-slate-50 via-slate-50/90 to-transparent transition-colors group-hover:from-white group-hover:via-white/90" />}
              </div>
            </div>}
          </div>
          <section className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="shrink-0 bg-white p-4 pb-3">
              <div className="flex items-center"><h3 className="flex-1 text-xs font-bold uppercase tracking-wider text-slate-500">Users</h3><span className="text-xs text-slate-400">{detailMembers.length}</span></div>
              <label className="relative mt-3 block"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input value={memberFilter} onChange={(event) => setMemberFilter(event.target.value)} placeholder="Search users" className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-brand-400" /></label>
            </div>
            <div className="scrollbar-thin min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain border-t border-slate-100 px-4 pb-4 pt-2">{detailMembers.map((member) => <div key={member} className="group flex items-center gap-3 rounded-xl px-1 py-2 transition hover:bg-slate-50"><Avatar name={member} className="size-8 rounded-lg" status="online" /><span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-700">{member}</span><button type="button" title={`Message ${member}`} aria-label={`Open direct message with ${member}`} onClick={() => openDirectMessage(member)} className="flex size-7 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-0 transition hover:bg-brand-50 hover:text-brand-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-200 group-hover:opacity-100 group-focus-within:opacity-100"><MessageSquare className="size-3.5" /></button></div>)}{detailMembers.length === 0 && <p className="py-3 text-center text-sm text-slate-400">No users found</p>}</div>
          </section>
        </div>
      </aside>
    </>}
    <AddConnectionDialog open={addConnectionOpen} defaultNick={session.user.nick} connections={activeNetworks} onOpenChange={setAddConnectionOpen} onConnected={(connection) => setNetworkID(connection.id)} />
    <DirectMessageDialog open={dmDialogOpen} users={directMessageCandidates} onOpenChange={setDMDialogOpen} onSelect={openDirectMessage} />
    <EditConnectionDialog connection={managingConnection} defaultNick={session.user.nick} onOpenChange={(open) => { if (!open) setManagingConnection(null) }} onChanged={(connection) => { if (connection) setNetworkID(connection.id) }} />
    <ChannelListDialog open={channelListOpen} networkID={networkID} networkName={network?.name ?? 'IRC'} canJoin={status === 'connected'} onOpenChange={setChannelListOpen} onJoin={joinChannel} />
  </main>
}

function DirectMessageDialog({ open, users, onOpenChange, onSelect }: { open: boolean; users: { nick: string; channels: string[] }[]; onOpenChange: (open: boolean) => void; onSelect: (nick: string) => void }) {
  const [filter, setFilter] = useState('')
  useEffect(() => { if (open) setFilter('') }, [open])
  const query = filter.trim()
  const visible = users.filter((user) => `${user.nick} ${user.channels.join(' ')}`.toLowerCase().includes(query.toLowerCase()))
  const select = (nick: string) => {
    const cleanNick = nick.trim()
    if (!cleanNick || /[\s,\0\r\n]/.test(cleanNick) || cleanNick.startsWith('#')) return
    onSelect(cleanNick)
    onOpenChange(false)
  }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-xl" title="New direct message" description="Find someone from your shared channels, or enter any IRC nickname.">
    <div className="flex gap-2"><label className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input autoFocus value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') select(filter) }} placeholder="Search users or enter a nickname" className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-brand-400 focus:ring-3 focus:ring-brand-100" /></label><Button disabled={!query} onClick={() => select(query)}>Message</Button></div>
    <div className="scrollbar-thin mt-4 max-h-[50vh] space-y-1 overflow-y-auto overscroll-contain pr-1">{visible.map((user) => <button key={ircCasefold(user.nick)} type="button" onClick={() => select(user.nick)} className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-slate-50"><Avatar name={user.nick} className="size-9 rounded-xl" status="online" /><span className="min-w-0 flex-1"><strong className="block truncate text-sm text-slate-800">{user.nick}</strong><span className="block truncate text-xs text-slate-400">{user.channels.length === 1 ? `Also in ${user.channels[0]}` : `Also in ${user.channels.slice(0, 3).join(', ')}`}</span></span><MessageSquare className="size-4 text-slate-300 transition group-hover:text-brand-500" /></button>)}{visible.length === 0 && <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center"><p className="text-sm text-slate-500">{query ? `No shared-channel user matches “${query}”.` : 'No shared-channel users are available yet.'}</p>{query && <button type="button" onClick={() => select(query)} className="mt-2 text-sm font-semibold text-brand-600 hover:underline">Message {query} anyway</button>}</div>}</div>
  </DialogContent></Dialog>
}

function MessageList({ messages, selfNick, highlightedMessageID, onOpenDirectMessage, onMessageRef }: { messages: SojuMessage[]; selfNick: string; highlightedMessageID: string; onOpenDirectMessage: (nick: string) => void; onMessageRef: (id: string, element: HTMLDivElement | null) => void }) {
  let previousDay = ''
  let previousSender = ''
  return <>{messages.map((message, index) => {
    const day = formatDay(message.timestamp)
    const separator = day !== previousDay
    previousDay = day
    const id = messageIdentity(message)
    const highlighted = id === highlightedMessageID
    const systemEvent = ['JOIN', 'PART', 'QUIT', 'KICK', 'NICK', 'BAN', 'UNBAN'].includes(message.command)
    if (systemEvent) {
      previousSender = ''
      return <div ref={(element) => onMessageRef(id, element)} className={`transition-colors duration-500 ${highlighted ? 'bg-amber-50' : ''}`} key={`${message.timestamp}-${message.raw}-${index}`}>{separator && <div className="my-5 flex items-center gap-3 px-6"><div className="h-px flex-1 bg-slate-200" /><span className="text-xs font-semibold text-slate-500">{day}</span><div className="h-px flex-1 bg-slate-200" /></div>}<div className="px-6 py-2" role="status"><p className="border-l-2 border-slate-200 pl-3 text-left text-xs italic leading-5 text-slate-500"><span className="not-italic text-slate-400">{formatTime(message.timestamp)}</span><span className="mx-2 text-slate-300">·</span>{message.text || message.raw}</p></div></div>
    }
    const sender = message.sender || 'IRC user'
    const compact = !separator && sender === previousSender
    previousSender = sender
    return <div ref={(element) => onMessageRef(id, element)} className={`transition-colors duration-500 ${highlighted ? 'bg-amber-50' : ''}`} key={`${message.timestamp}-${message.raw}-${index}`}>{separator && <div className="my-5 flex items-center gap-3 px-6"><div className="h-px flex-1 bg-slate-200" /><span className="text-xs font-semibold text-slate-500">{day}</span><div className="h-px flex-1 bg-slate-200" /></div>}<article className={`group flex gap-3 px-6 hover:bg-slate-50 ${compact ? 'py-0.5' : 'pb-1 pt-3'}`}><div className="w-9 shrink-0">{compact ? <time className="hidden pt-1 text-[10px] text-slate-400 group-hover:block">{formatTime(message.timestamp)}</time> : <Avatar name={sender} className="size-9 rounded-xl" />}</div><div className="min-w-0 flex-1">{!compact && <div className="group/sender flex items-baseline gap-2"><span className="text-sm font-bold text-slate-900">{sender}</span><time className="text-[11px] text-slate-400">{formatTime(message.timestamp)}</time>{!sameIRCTarget(sender, selfNick) && <button type="button" title={`Message ${sender}`} aria-label={`Open direct message with ${sender}`} onClick={() => onOpenDirectMessage(sender)} className="ml-auto flex size-6 items-center justify-center rounded-md text-slate-400 opacity-0 transition hover:bg-brand-50 hover:text-brand-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-200 group-hover/sender:opacity-100"><MessageSquare className="size-3.5" /></button>}</div>}<div className="break-words text-sm leading-6 text-slate-700 [&_a]:font-medium [&_a]:text-brand-600 [&_a]:underline [&_a]:decoration-brand-200 [&_a]:underline-offset-2 hover:[&_a]:decoration-brand-500 [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.82rem] [&_em]:italic [&_pre]:my-2 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-slate-900 [&_pre]:p-3 [&_pre]:text-slate-100 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_strong]:font-bold [&_strong]:text-slate-900" dangerouslySetInnerHTML={{ __html: markdown(message.text || message.raw) }} /></div></article></div>
  })}</>
}
