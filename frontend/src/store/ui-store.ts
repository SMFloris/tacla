import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type Presence = 'online' | 'away' | 'offline'

interface UIState {
  organizationID: number | null
  channelID: number | null
  channelVisit: number
  channelVisitedAt: string
  detailsOpen: boolean
  mobileSidebarOpen: boolean
  drafts: Record<string, string>
  presence: Record<string, Presence>
  typing: Record<string, number[]>
  setSession: (organizationID: number) => void
  clearSession: () => void
  selectChannel: (channelID: number) => void
  setDetailsOpen: (open: boolean) => void
  setMobileSidebarOpen: (open: boolean) => void
  setDraft: (key: string, value: string) => void
  setPresence: (userID: number, status: Presence) => void
  setTyping: (channelID: number, userID: number, active: boolean) => void
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      organizationID: null,
      channelID: null,
	  channelVisit: 0,
	  channelVisitedAt: '',
      detailsOpen: true,
      mobileSidebarOpen: false,
      drafts: {},
      presence: {},
      typing: {},
      setSession: (organizationID) => set({ organizationID, channelID: null }),
      clearSession: () => set({ organizationID: null, channelID: null }),
      selectChannel: (channelID) => set((state) => ({ channelID, channelVisit: state.channelVisit + 1, channelVisitedAt: new Date().toISOString(), mobileSidebarOpen: false })),
      setDetailsOpen: (detailsOpen) => set({ detailsOpen }),
      setMobileSidebarOpen: (mobileSidebarOpen) => set({ mobileSidebarOpen }),
      setDraft: (key, value) => set((state) => ({ drafts: { ...state.drafts, [key]: value } })),
      setPresence: (userID, status) => set((state) => ({ presence: { ...state.presence, [userID]: status } })),
      setTyping: (channelID, userID, active) => set((state) => {
        const current = state.typing[channelID] ?? []
        return { typing: { ...state.typing, [channelID]: active ? [...new Set([...current, userID])] : current.filter((id) => id !== userID) } }
      }),
    }),
    {
      name: 'tacla-ui-v2',
      partialize: (state) => ({ organizationID: state.organizationID, channelID: state.channelID, detailsOpen: state.detailsOpen }),
    },
  ),
)
