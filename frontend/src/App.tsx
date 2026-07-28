import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle } from 'lucide-react'
import { useEffect } from 'react'
import { LoginScreen } from './components/login-screen'
import { SojuWorkspace } from './components/soju-workspace'
import { api, APIError } from './lib/api'

export default function App() {
  const queryClient = useQueryClient()
  const session = useQuery({ queryKey: ['auth', 'session'], queryFn: api.session, retry: false, staleTime: 5 * 60_000 })
  const login = useMutation({
    mutationFn: ({ name, password }: { name: string; password: string }) => api.login(name, password),
    onSuccess: (value) => {
      queryClient.setQueryData(['auth', 'session'], value)
    },
  })
  const logout = useMutation({
    mutationFn: api.logout,
    onSettled: () => {
      queryClient.setQueryData(['auth', 'session'], null)
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' })
    },
  })

  useEffect(() => {
    const unauthorized = () => {
      queryClient.setQueryData(['auth', 'session'], null)
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' })
    }
    window.addEventListener('tacla:unauthorized', unauthorized)
    return () => window.removeEventListener('tacla:unauthorized', unauthorized)
  }, [queryClient])

  if (session.isLoading) return <div className="flex h-full items-center justify-center bg-slate-950 text-white"><LoaderCircle className="size-6 animate-spin text-brand-400" /></div>
  if (!session.data) {
    const serviceError = session.error && (!(session.error instanceof APIError) || session.error.status !== 401) ? 'The Tacla service is currently unavailable.' : undefined
    return <LoginScreen pending={login.isPending} serviceError={serviceError} onLogin={(name, password) => login.mutateAsync({ name, password }).then(() => undefined)} />
  }
  return <SojuWorkspace session={session.data} onLogout={() => logout.mutate()} />
}
