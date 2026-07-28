import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ExternalLink, Globe2, LoaderCircle, MapPin, Pencil, PlugZap, Plus, Server, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import type { CreateConnection, NetworkCatalog as NetworkCatalogEntry, SojuNetwork } from '../types'
import { Button } from './ui/button'
import { Dialog, DialogContent } from './ui/dialog'

export function AddConnectionDialog({ open, defaultNick, connections, onOpenChange, onConnected }: {
  open: boolean
  defaultNick: string
  connections: SojuNetwork[]
  onOpenChange: (open: boolean) => void
  onConnected: (connection: SojuNetwork) => void
}) {
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<NetworkCatalogEntry | null>(null)
  const networks = useQuery({ queryKey: ['network-catalog'], queryFn: api.networks, enabled: open })
  const create = useMutation({
    mutationFn: api.createConnection,
    onSuccess: async (connection) => {
      await queryClient.invalidateQueries({ queryKey: ['soju-connections'] })
      setSelected(null)
      onConnected(connection)
    },
  })
  return <>
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-5xl" title="Add connection" description="Choose an IRC network from the shared directory."><div className="grid max-h-[65vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2">{networks.isLoading ? <div className="col-span-full flex h-40 items-center justify-center"><LoaderCircle className="size-6 animate-spin text-brand-500" /></div> : networks.isError ? <p className="col-span-full rounded-lg bg-red-50 p-3 text-sm text-red-700">The network directory could not be loaded.</p> : networks.data?.map((network) => {
      const connected = connections.some((item) => item.name.toLocaleLowerCase() === network.name.toLocaleLowerCase())
      return <button key={network.id} type="button" disabled={connected} onClick={() => { onOpenChange(false); setSelected(network) }} className="rounded-2xl border border-slate-200 p-4 text-left transition hover:border-brand-300 hover:bg-brand-50/30 disabled:cursor-default disabled:opacity-50"><div className="flex items-start gap-3"><div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><Globe2 className="size-5" /></div><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><span className="font-semibold text-slate-900">{network.name}</span>{connected && <span className="text-[10px] font-semibold uppercase text-emerald-600">Connected</span>}</div><p className="truncate text-xs text-slate-500">{network.address}</p></div></div><p className="mt-3 line-clamp-2 min-h-10 text-xs leading-5 text-slate-500">{network.information}</p>{network.server_locations.length > 0 && <p className="mt-3 flex items-center gap-1 text-[11px] text-slate-400"><MapPin className="size-3" />{network.server_locations.join(', ')}</p>}</button>
    })}</div></DialogContent></Dialog>
    <Dialog open={selected !== null} onOpenChange={(nextOpen) => { if (!nextOpen) { setSelected(null); create.reset() } }}>{selected && <DialogContent className="max-w-2xl" title={`Connect to ${selected.name}`} description="Set the identity Soju should use for this upstream connection."><ConnectionForm network={selected} defaultNick={defaultNick} pending={create.isPending} error={mutationError(create.error)} submitLabel={`Connect to ${selected.name}`} onSubmit={(value) => create.mutate(value)} /></DialogContent>}</Dialog>
  </>
}

export function EditConnectionDialog({ connection, defaultNick, onOpenChange, onChanged }: {
  connection: SojuNetwork | null
  defaultNick: string
  onOpenChange: (open: boolean) => void
  onChanged: (connection?: SojuNetwork) => void
}) {
  const queryClient = useQueryClient()
  const update = useMutation({ mutationFn: ({ id, value }: { id: number; value: CreateConnection }) => api.updateConnection(id, value), onSuccess: async (value) => { await queryClient.invalidateQueries({ queryKey: ['soju-connections'] }); onOpenChange(false); onChanged(value) } })
  const remove = useMutation({ mutationFn: api.deleteConnection, onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['soju-connections'] }); onOpenChange(false); onChanged() } })
  return <Dialog open={connection !== null} onOpenChange={onOpenChange}>{connection && <DialogContent title={`Manage ${connection.name}`} description="Update this connection, or remove it from your Soju account."><ConnectionForm connection={connection} defaultNick={defaultNick} pending={update.isPending} error={mutationError(update.error)} submitLabel="Save changes" onSubmit={(value) => update.mutate({ id: connection.id, value })} /><div className="mt-4 border-t border-slate-200 pt-4"><Button variant="danger" className="w-full" disabled={remove.isPending} onClick={() => { if (window.confirm(`Delete the ${connection.name} connection?`)) remove.mutate(connection.id) }}>{remove.isPending ? <LoaderCircle className="mr-2 size-4 animate-spin" /> : <Trash2 className="mr-2 size-4" />}Delete connection</Button>{mutationError(remove.error) && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{mutationError(remove.error)}</p>}</div></DialogContent>}</Dialog>
}

export function ConnectionsScreen({ defaultNick, connections, onClose, onConnectionsChanged }: {
  defaultNick: string
  connections: SojuNetwork[]
  onClose: () => void
  onConnectionsChanged: (connection?: SojuNetwork) => void
}) {
  const queryClient = useQueryClient()
  const [directoryOpen, setDirectoryOpen] = useState(false)
  const [selectedNetwork, setSelectedNetwork] = useState<NetworkCatalogEntry | null>(null)
  const [editing, setEditing] = useState<SojuNetwork | null>(null)
  const [deleting, setDeleting] = useState<SojuNetwork | null>(null)
  const networks = useQuery({ queryKey: ['network-catalog'], queryFn: api.networks, enabled: directoryOpen })
  const refresh = async (connection?: SojuNetwork) => {
    await queryClient.invalidateQueries({ queryKey: ['soju-connections'] })
    onConnectionsChanged(connection)
  }
  const create = useMutation({ mutationFn: api.createConnection, onSuccess: async (connection) => { setSelectedNetwork(null); await refresh(connection) } })
  const update = useMutation({ mutationFn: ({ id, value }: { id: number; value: CreateConnection }) => api.updateConnection(id, value), onSuccess: async (connection) => { setEditing(null); await refresh(connection) } })
  const remove = useMutation({ mutationFn: api.deleteConnection, onSuccess: async () => { setDeleting(null); await refresh() } })

  return <section className="absolute inset-0 z-40 overflow-y-auto bg-slate-50">
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-6 py-4 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center gap-4"><Button variant="ghost" size="icon" onClick={onClose} aria-label="Back to chat"><ArrowLeft className="size-5" /></Button><div className="min-w-0 flex-1"><h1 className="text-xl font-bold text-slate-950">Connections</h1><p className="text-sm text-slate-500">Manage the IRC networks connected to your Soju account.</p></div><Button onClick={() => setDirectoryOpen(true)}><Plus className="mr-2 size-4" />Add connection</Button></div>
    </header>
    <div className="mx-auto max-w-5xl p-6">
      {connections.length === 0 ? <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center"><Server className="mx-auto size-10 text-brand-500" /><h2 className="mt-4 text-lg font-bold text-slate-900">No connections yet</h2><p className="mt-1 text-sm text-slate-500">Add an IRC network to start chatting.</p><Button className="mt-5" onClick={() => setDirectoryOpen(true)}><Plus className="mr-2 size-4" />Add connection</Button></div> : <div className="grid gap-4 md:grid-cols-2">{connections.map((connection) => <article key={connection.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-start gap-3"><div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Globe2 className="size-5" /></div><div className="min-w-0 flex-1"><h2 className="font-bold text-slate-950">{connection.name}</h2><p className="mt-1 truncate text-xs text-slate-500">{connection.address}</p></div></div><dl className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-xs"><div><dt className="text-slate-400">Nickname</dt><dd className="mt-1 font-semibold text-slate-700">{connection.nickname}</dd></div><div><dt className="text-slate-400">Username</dt><dd className="mt-1 truncate font-semibold text-slate-700">{connection.username}</dd></div></dl><div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => setDeleting(connection)} className="text-red-600 hover:bg-red-50 hover:text-red-700"><Trash2 className="mr-2 size-4" />Delete</Button><Button variant="secondary" onClick={() => setEditing(connection)}><Pencil className="mr-2 size-4" />Edit</Button></div></article>)}</div>}
    </div>

    <Dialog open={directoryOpen} onOpenChange={setDirectoryOpen}><DialogContent className="max-w-5xl" title="Add connection" description="Choose an IRC network from the shared directory."><div className="grid max-h-[60vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2">{networks.isLoading ? <div className="col-span-full flex h-40 items-center justify-center"><LoaderCircle className="size-6 animate-spin text-brand-500" /></div> : networks.isError ? <p className="col-span-full rounded-lg bg-red-50 p-3 text-sm text-red-700">The network directory could not be loaded.</p> : networks.data?.map((network) => {
      const connected = connections.some((item) => item.name.toLocaleLowerCase() === network.name.toLocaleLowerCase())
      return <button key={network.id} type="button" disabled={connected} onClick={() => { setDirectoryOpen(false); setSelectedNetwork(network) }} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-brand-300 hover:bg-brand-50/30 disabled:cursor-default disabled:opacity-50"><div className="flex size-9 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><Globe2 className="size-4" /></div><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><span className="font-semibold text-slate-900">{network.name}</span>{connected && <span className="text-[10px] font-semibold uppercase text-emerald-600">Connected</span>}</div><p className="truncate text-xs text-slate-500">{network.address}</p>{network.server_locations.length > 0 && <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-400"><MapPin className="size-3" />{network.server_locations.join(', ')}</p>}</div></button>
    })}</div></DialogContent></Dialog>

    <Dialog open={selectedNetwork !== null} onOpenChange={(open) => { if (!open) { setSelectedNetwork(null); create.reset() } }}>{selectedNetwork && <DialogContent className="max-w-2xl" title={`Connect to ${selectedNetwork.name}`} description="Set the identity Soju should use for this upstream connection."><ConnectionForm network={selectedNetwork} defaultNick={defaultNick} pending={create.isPending} error={mutationError(create.error)} submitLabel={`Connect to ${selectedNetwork.name}`} onSubmit={(value) => create.mutate(value)} /></DialogContent>}</Dialog>

    <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) { setEditing(null); update.reset() } }}>{editing && <DialogContent title={`Edit ${editing.name}`} description="Changing identity or credentials reconnects this upstream network."><ConnectionForm connection={editing} defaultNick={defaultNick} pending={update.isPending} error={mutationError(update.error)} submitLabel="Save changes" onSubmit={(value) => update.mutate({ id: editing.id, value })} /></DialogContent>}</Dialog>

    <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) { setDeleting(null); remove.reset() } }}>{deleting && <DialogContent title={`Delete ${deleting.name}?`} description="This removes the connection and its Soju network configuration. This action cannot be undone.">{mutationError(remove.error) && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{mutationError(remove.error)}</p>}<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button><Button className="bg-red-600 hover:bg-red-700" disabled={remove.isPending} onClick={() => remove.mutate(deleting.id)}>{remove.isPending ? <LoaderCircle className="mr-2 size-4 animate-spin" /> : <Trash2 className="mr-2 size-4" />}Delete connection</Button></div></DialogContent>}</Dialog>
  </section>
}

function mutationError(error: unknown) { return error instanceof Error ? error.message : '' }

function ConnectionForm({ network, connection, defaultNick, pending, error, submitLabel, onSubmit }: { network?: NetworkCatalogEntry; connection?: SojuNetwork; defaultNick: string; pending: boolean; error: string; submitLabel: string; onSubmit: (value: CreateConnection) => void }) {
  const [advanced, setAdvanced] = useState(false)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const serverPassword = String(data.get('server_password') ?? '')
    const saslUsername = String(data.get('sasl_username') ?? '').trim()
    const saslPassword = String(data.get('sasl_password') ?? '')
    const value: CreateConnection = { network_id: network?.id, nick: String(data.get('nick') ?? '').trim(), username: String(data.get('username') ?? '').trim(), realname: String(data.get('realname') ?? '').trim(), auto_away: data.get('auto_away') === 'on' }
    if (serverPassword) value.server_password = serverPassword
    if ((connection && saslPassword) || (!connection && (saslUsername || saslPassword))) {
      value.sasl_username = saslUsername || connection?.sasl_username
      value.sasl_password = saslPassword
    }
    onSubmit(value)
  }
  const input = 'mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-brand-400'
  const address = network?.address ?? connection?.address
  return <form onSubmit={submit} className="space-y-4"><div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600"><div className="flex items-center gap-2 font-semibold text-slate-800"><Server className="size-4" />{address}</div>{network?.webchat_url && <a className="mt-2 inline-flex items-center gap-1 text-brand-600 hover:underline" href={network.webchat_url} target="_blank" rel="noreferrer">Network webchat <ExternalLink className="size-3" /></a>}</div><label className="block text-sm font-medium text-slate-700">Nickname<input className={input} name="nick" defaultValue={connection?.nickname ?? defaultNick} required autoFocus /></label><div className="grid grid-cols-2 gap-3"><label className="block text-sm font-medium text-slate-700">Username<input className={input} name="username" defaultValue={connection?.username ?? defaultNick} /></label><label className="block text-sm font-medium text-slate-700">Real name<input className={input} name="realname" defaultValue={connection?.realname ?? defaultNick} /></label></div><button type="button" className="text-sm font-semibold text-brand-600 hover:underline" onClick={() => setAdvanced((value) => !value)}>{advanced ? 'Hide optional credentials' : 'Update optional credentials'}</button>{advanced && <div className="space-y-3 rounded-xl border border-slate-200 p-3"><label className="block text-sm font-medium text-slate-700">Server password<input className={input} name="server_password" type="password" autoComplete="off" placeholder={connection?.has_server_password ? 'Leave blank to keep current password' : ''} /></label><div className="grid grid-cols-2 gap-3"><label className="block text-sm font-medium text-slate-700">SASL username<input className={input} name="sasl_username" autoComplete="username" placeholder={connection?.sasl_username || ''} /></label><label className="block text-sm font-medium text-slate-700">SASL password<input className={input} name="sasl_password" type="password" autoComplete="new-password" placeholder={connection?.has_sasl_password ? 'Leave blank to keep' : ''} /></label></div></div>}<label className="flex items-center gap-2 text-sm text-slate-600"><input name="auto_away" type="checkbox" defaultChecked={connection?.auto_away ?? true} />Set away automatically when disconnected</label>{error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}<Button className="w-full" type="submit" disabled={pending}>{pending ? <LoaderCircle className="mr-2 size-4 animate-spin" /> : <PlugZap className="mr-2 size-4" />}{pending ? 'Saving…' : submitLabel}</Button></form>
}
