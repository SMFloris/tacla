import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'

export const queryKeys = {
  organizations: ['organizations'] as const,
  users: ['users'] as const,
  memberships: (orgID: number) => ['organization-users', orgID] as const,
  channels: (orgID: number) => ['channels', orgID] as const,
  channelUsers: (channelID: number) => ['channel-users', channelID] as const,
  messages: (orgID: number, channelID: number, search = '') => ['messages', orgID, channelID, search] as const,
}

export function useOrganizations() {
  return useQuery({ queryKey: queryKeys.organizations, queryFn: api.organizations, staleTime: 60_000 })
}

export function useUsers() {
  return useQuery({ queryKey: queryKeys.users, queryFn: api.users, staleTime: 60_000 })
}

export function useMemberships(orgID: number | null) {
	return useQuery({ queryKey: queryKeys.memberships(orgID ?? 0), queryFn: () => api.organizationUsers(orgID!), enabled: Boolean(orgID), staleTime: 30_000 })
}

export function useChannels(orgID: number | null) {
	return useQuery({ queryKey: queryKeys.channels(orgID ?? 0), queryFn: () => api.channels(orgID!), enabled: Boolean(orgID), staleTime: 20_000 })
}

export function useChannelUsers(channelID: number | null) {
	return useQuery({ queryKey: queryKeys.channelUsers(channelID ?? 0), queryFn: () => api.channelUsers(channelID!), enabled: Boolean(channelID), staleTime: 15_000 })
}
