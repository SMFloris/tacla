import type { Message } from '../types'

export interface MessageCache {
  messages: Message[]
  historyLoaded: boolean
}

const DB_NAME = 'tacla-client'
const VERSION = 1

function connect(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains('messages')) database.createObjectStore('messages')
      if (!database.objectStoreNames.contains('drafts')) database.createObjectStore('drafts')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function read<T>(store: string, key: string): Promise<T | undefined> {
  if (!('indexedDB' in window)) return undefined
  const database = await connect()
  return new Promise<T | undefined>((resolve, reject) => {
    const request = database.transaction(store, 'readonly').objectStore(store).get(key)
    request.onsuccess = () => resolve(request.result as T | undefined)
    request.onerror = () => reject(request.error)
  }).finally(() => database.close())
}

async function write<T>(store: string, key: string, value: T): Promise<void> {
  if (!('indexedDB' in window)) return
  const database = await connect()
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(store, 'readwrite')
    transaction.objectStore(store).put(value, key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  }).finally(() => database.close())
}

const cacheKey = (orgID: number, channelID: number) => `${orgID}:${channelID}`
const draftKey = (userID: number, channelID: number) => `${userID}:${channelID}`

async function getMessageCache(orgID: number, channelID: number): Promise<MessageCache | undefined> {
  const cached = await read<Message[] | MessageCache>('messages', cacheKey(orgID, channelID))
  if (!cached) return undefined
  // Message arrays were written by older frontend versions after a history
  // request, so retain them as complete caches during the format migration.
  if (Array.isArray(cached)) return { messages: cached, historyLoaded: true }
  return cached
}

async function appendMessage(orgID: number, channelID: number, message: Message): Promise<void> {
  if (!('indexedDB' in window)) return
  const database = await connect()
  return new Promise<void>((resolve, reject) => {
	const transaction = database.transaction('messages', 'readwrite')
	const store = transaction.objectStore('messages')
	const request = store.get(cacheKey(orgID, channelID))
	request.onsuccess = () => {
	  const raw = request.result as Message[] | MessageCache | undefined
	  const cached = Array.isArray(raw) ? { messages: raw, historyLoaded: true } : raw ?? { messages: [], historyLoaded: false }
	  const duplicate = cached.messages.some((current) => current.timestamp === message.timestamp && current.message === message.message && (current.sender_uuid || current.sender_nick) === (message.sender_uuid || message.sender_nick))
	  const messages = duplicate ? cached.messages : [...cached.messages, message].sort((left, right) => left.timestamp.localeCompare(right.timestamp))
	  store.put({ messages: messages.slice(-500), historyLoaded: cached.historyLoaded }, cacheKey(orgID, channelID))
	}
	request.onerror = () => reject(request.error)
	transaction.oncomplete = () => resolve()
	transaction.onerror = () => reject(transaction.error)
  }).finally(() => database.close())
}

export const offlineStore = {
  getMessageCache,
	appendMessage,
  getMessages: async (orgID: number, channelID: number) => (await getMessageCache(orgID, channelID))?.messages,
  setMessages: (orgID: number, channelID: number, messages: Message[], historyLoaded = true) =>
    write<MessageCache>('messages', cacheKey(orgID, channelID), { messages: messages.slice(-500), historyLoaded }),
  getDraft: (userID: number, channelID: number) => read<string>('drafts', draftKey(userID, channelID)),
  setDraft: (userID: number, channelID: number, draft: string) => write('drafts', draftKey(userID, channelID), draft),
}
