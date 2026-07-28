import { ArrowRight, Building2, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useOrganizations } from '../hooks/use-workspace'
import { useUIStore } from '../store/ui-store'
import type { User } from '../types'
import { Button } from './ui/button'

export function SessionGate({ user }: { user: User }) {
  const organizations = useOrganizations()
  const [organizationID, setOrganizationID] = useState<number | null>(null)
  const setSession = useUIStore((state) => state.setSession)

  useEffect(() => {
    if (!organizationID && organizations.data?.[0]) setOrganizationID(organizations.data[0].id)
  }, [organizationID, organizations.data])

  const loading = organizations.isLoading
  const empty = !loading && organizations.data?.length === 0

  return (
    <main className="soft-grid flex min-h-full items-center justify-center bg-slate-50 p-6">
      <section className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 shadow-xl sm:p-10">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><Building2 className="size-6" /></div>
        <p className="mt-7 text-sm font-semibold text-brand-600">Signed in as {user.name}</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-950">Choose a workspace</h1>
        <p className="mt-2 text-sm leading-6 text-slate-500">Only organizations where you are a member are shown.</p>

            {empty ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6">
                <p className="font-semibold text-slate-800">No organizations yet</p>
                <p className="mt-1 text-sm leading-6 text-slate-500">Ask an organization administrator to add this account, or create an organization through the administration API.</p>
              </div>
            ) : (
              <div className="space-y-5">
                <label className="mt-7 block">
                  <span className="mb-2 block text-sm font-semibold text-slate-700">Organization</span>
                  <select value={organizationID ?? ''} onChange={(event) => setOrganizationID(Number(event.target.value))} disabled={loading} className="h-12 w-full rounded-xl border border-slate-200 bg-white px-4 text-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100">
                    {organizations.data?.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
                  </select>
                </label>
                <Button className="mt-5 h-12 w-full" disabled={!organizationID} onClick={() => organizationID && setSession(organizationID)}>
                  {loading ? <LoaderCircle className="size-4 animate-spin" /> : <>Enter workspace <ArrowRight className="size-4" /></>}
                </Button>
              </div>
            )}
      </section>
    </main>
  )
}
