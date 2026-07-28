import { api } from './api'
import { offlineStore } from './indexed-db'
import type { Message } from '../types'

// Keep this false while testing VictoriaLogs history requests. Change it to
// true to restore IndexedDB-backed message history without touching the chat UI.
export const INDEXED_DB_MESSAGE_CACHE_ENABLED = false

export async function loadMessageHistory(organizationID: number, channelID: number, search: string): Promise<Message[]> {
  if (search || !INDEXED_DB_MESSAGE_CACHE_ENABLED) {
    return api.messages(organizationID, channelID, undefined, search)
  }

  const cached = await offlineStore.getMessageCache(organizationID, channelID).catch(() => undefined)
  if (cached?.historyLoaded) return cached.messages

  try {
    const result = await api.messages(organizationID, channelID)
    const combined = [...result, ...(cached?.messages ?? [])]
      .filter((message, index, items) =>
        items.findIndex((candidate) => candidate.timestamp === message.timestamp && candidate.message === message.message && (candidate.sender_uuid || candidate.sender_nick) === (message.sender_uuid || message.sender_nick)) === index,
      )
      .sort((left, right) => left.timestamp.localeCompare(right.timestamp))
    await offlineStore.setMessages(organizationID, channelID, combined, true).catch(() => undefined)
    return combined
  } catch (error) {
    if (cached) return cached.messages
    throw error
  }
}

export async function cacheLiveMessage(organizationID: number, channelID: number, message: Message): Promise<void> {
  if (!INDEXED_DB_MESSAGE_CACHE_ENABLED) return
  await offlineStore.appendMessage(organizationID, channelID, message)
}
