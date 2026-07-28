import type { Channel, ChannelUser, CreateConnection, IRCChannelList, Message, NetworkCatalog, Organization, OrganizationUser, SojuMessage, SojuNetwork, SojuSession, User } from '../types'

const configuredBase = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

export class APIError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${configuredBase}${path}`, {
	...init,
	credentials: 'include',
	headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) {
	if (response.status === 401 && path !== '/api/v1/login') {
	  window.dispatchEvent(new Event('tacla:unauthorized'))
	}
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new APIError(response.status, body?.error ?? `Request failed (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  session: async () => {
	return request<SojuSession>('/api/v1/session')
  },
  login: async (name: string, password: string) => {
	return request<SojuSession>('/api/v1/login', { method: 'POST', body: JSON.stringify({ login: name, password }) })
  },
  logout: async () => {
	await request<void>('/api/v1/logout', { method: 'POST' })
  },
	networks: () => request<NetworkCatalog[]>('/api/v1/networks'),
	connections: () => request<SojuNetwork[]>('/api/v1/connections'),
	conversations: (network: number) => request<string[]>(`/api/v1/conversations?network=${encodeURIComponent(network)}`),
	createConnection: (value: CreateConnection) => request<SojuNetwork>('/api/v1/connections', { method: 'POST', body: JSON.stringify(value) }),
	updateConnection: (id: number, value: CreateConnection) => request<SojuNetwork>(`/api/v1/connections/${id}`, { method: 'PUT', body: JSON.stringify(value) }),
	deleteConnection: (id: number) => request<void>(`/api/v1/connections/${id}`, { method: 'DELETE' }),
	connectionChannels: (id: number, refresh = false) => request<IRCChannelList>(`/api/v1/connections/${id}/channels${refresh ? '?refresh=1' : ''}`),
	upload: async (file: File) => {
	  const response = await fetch(`${configuredBase}/api/v1/uploads`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': file.type || 'application/octet-stream', 'Content-Disposition': `attachment; filename="${file.name.replaceAll('"', '')}"` }, body: file })
	  if (!response.ok) {
		if (response.status === 401) window.dispatchEvent(new Event('tacla:unauthorized'))
		const body = (await response.json().catch(() => null)) as { error?: string } | null
		throw new APIError(response.status, body?.error ?? `Upload failed (${response.status})`)
	  }
	  return response.json() as Promise<{ url: string }>
	},
	sojuMessages: (network: number, target?: string, search?: string, before?: string) => {
	  const query = new URLSearchParams({ network: String(network), limit: '200' })
	  if (target) query.set('target', target)
	  if (search) query.set('search', search)
	  if (before) query.set('before', before)
	  return request<SojuMessage[]>(`/api/v1/messages?${query}`)
	},
  organizations: () => request<Organization[]>('/api/v1/organizations/'),
  users: () => request<User[]>('/api/v1/users/'),
  organizationUsers: (orgID: number) => request<OrganizationUser[]>(`/api/v1/organization-users/?org_id=${orgID}`),
  channels: (orgID: number) => request<Channel[]>(`/api/v1/channels/?org_id=${orgID}`),
  createChannel: (value: Pick<Channel, 'org_id' | 'type' | 'name' | 'is_public'> & { user_ids?: number[] }) =>
    request<Channel>('/api/v1/channels/', { method: 'POST', body: JSON.stringify(value) }),
  channelUsers: (channelID: number) => request<ChannelUser[]>(`/api/v1/channel-users/?channel_id=${channelID}`),
  messages: (orgID: number, channelID: number, timestamp?: string, search?: string) => {
    const query = new URLSearchParams({ org_id: String(orgID), channel_id: String(channelID) })
    if (timestamp) query.set('timestamp', timestamp)
    if (search) query.set('search', search)
    return request<Message[]>(`/messages?${query}`)
  },
  createChannelUser: (value: Pick<ChannelUser, 'user_id' | 'channel_id'> & Partial<Pick<ChannelUser, 'last_read_timestamp'>>) =>
    request<ChannelUser>('/channel-users', { method: 'POST', body: JSON.stringify(value) }),
  updateChannelUser: (id: number, value: Pick<ChannelUser, 'user_id' | 'channel_id' | 'last_read_timestamp'>) =>
	request<ChannelUser>(`/api/v1/channel-users/${id}`, { method: 'PUT', body: JSON.stringify(value) }),
}

export function sojuWebsocketURL() {
  const base = configuredBase || window.location.origin
  const url = new URL('/ws', base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}

export function websocketURL(orgID: number) {
  const base = configuredBase || window.location.origin
  const url = new URL('/api/v1/ws', base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.search = new URLSearchParams({ organization_id: String(orgID) }).toString()
  return url.toString()
}
