export interface Organization {
  id: number
  name: string
  created_at: string
  updated_at: string
}

export interface User {
  id: number
  name: string
  created_at: string
  updated_at: string
}

export interface AuthSession {
  user: User
  csrf_token: string
  expires_at: string
}

export interface OrganizationUser {
  id: number
  user_id: number
  org_id: number
  role: 'admin' | 'user'
  created_at: string
  updated_at: string
}

export interface Channel {
  id: number
  org_id: number
  type: 'normal' | 'dm'
  name: string
  is_public: boolean
  irc_name: string
  created_at: string
  updated_at: string
}

export interface ChannelUser {
  id: number
  user_id: number
  channel_id: number
  last_read_timestamp: string | null
  created_at: string
}

export interface Message {
  timestamp: string
  org_id: number
  channel_id: number
  channel_type?: Channel['type']
  sender_uuid?: string | number
  sender_nick?: string
  sender_ident?: string
  sender_account_id?: string
  sender_account_name?: string
  message: string
  is_action?: boolean
  status_target?: string
  pending?: boolean
  failed?: boolean
}

export interface RealtimeEvent {
  type: 'message' | 'message_sent' | 'typing' | 'presence' | string
  organization_id: number
  channel_id?: number
  user_id?: number
  sender?: string
  content?: string
  status?: 'online' | 'away' | 'offline'
  active?: boolean
  at: string
}

export interface SojuNetwork {
  id: number
  name: string
  address: string
  nickname: string
  username: string
  realname: string
  auto_away: boolean
  has_server_password: boolean
  sasl_username: string
  has_sasl_password: boolean
  channels: string[]
}

export interface NetworkCatalog {
  id: number
  name: string
  address: string
  icon: string
  webchat_url: string
  services: string[]
  support_channels: string[]
  server_locations: string[]
  servers: string[]
  server_list_url: string
  statistics_url: string
  information: string
  created_at: string
}

export interface CreateConnection {
  network_id?: number
  nick: string
  username?: string
  realname?: string
  server_password?: string
  sasl_username?: string
  sasl_password?: string
  auto_away?: boolean
}

export interface IRCChannel {
  name: string
  users: number
  topic: string
}

export interface IRCChannelList {
  channels: IRCChannel[]
  cached_at: string
}

export interface SojuSession {
  user: {
    id: number
    username: string
    nick: string
    admin: boolean
  }
  networks: SojuNetwork[]
  expires_at: string
}

export interface SojuMessage {
  network_id: number
  network: string
  target: string
  timestamp: string
  command: string
  sender?: string
  text?: string
  raw: string
}
