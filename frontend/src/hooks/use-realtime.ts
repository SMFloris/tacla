import { useEffect, useRef, useState } from 'react'
import { websocketURL } from '../lib/api'
import { useUIStore } from '../store/ui-store'
import type { RealtimeEvent } from '../types'

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

export function useRealtime(orgID: number | null, userID: number | null, onEvent: (event: RealtimeEvent) => void) {
  const [status, setStatus] = useState<ConnectionStatus>('disconnected')
  const socketRef = useRef<WebSocket | null>(null)
  const callbackRef = useRef(onEvent)
  const retryRef = useRef(0)
  const setPresence = useUIStore((state) => state.setPresence)
  const setTyping = useUIStore((state) => state.setTyping)

  useEffect(() => { callbackRef.current = onEvent }, [onEvent])

  useEffect(() => {
    if (!orgID || !userID) return
    let cancelled = false
    let reconnectTimer: number | undefined

    const connect = () => {
      if (cancelled) return
      setStatus('connecting')
      const socket = new WebSocket(websocketURL(orgID))
      socketRef.current = socket
      socket.onopen = () => {
        retryRef.current = 0
        setStatus('connected')
        setPresence(userID, 'online')
      }
      socket.onmessage = (message) => {
        try {
          const event = JSON.parse(message.data as string) as RealtimeEvent
          if (event.type === 'presence' && event.user_id && event.status) setPresence(event.user_id, event.status)
          if (event.type === 'typing' && event.channel_id && event.user_id) setTyping(event.channel_id, event.user_id, event.active !== false)
          callbackRef.current(event)
        } catch {
          // Ignore malformed or future server events without dropping the socket.
        }
      }
      socket.onclose = () => {
        if (cancelled) return
        setStatus('disconnected')
        retryRef.current += 1
        const delay = Math.min(10_000, 750 * 2 ** retryRef.current)
        reconnectTimer = window.setTimeout(connect, delay)
      }
      socket.onerror = () => socket.close()
    }

	// Deferring the first connection prevents React Strict Mode's development
	// effect probe from opening and immediately aborting a WebSocket handshake.
	reconnectTimer = window.setTimeout(connect, 0)
    return () => {
      cancelled = true
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      socketRef.current?.close(1000, 'Session changed')
      socketRef.current = null
      setStatus('disconnected')
    }
  }, [orgID, setPresence, setTyping, userID])

  const sendMessage = (channelID: number, content: string) => {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify({ type: 'send_message', channel_id: channelID, content }))
    return true
  }

  return { status, sendMessage }
}
