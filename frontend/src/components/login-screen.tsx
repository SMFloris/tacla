import { FormEvent, useState } from 'react'
import { Command, Database, LoaderCircle, LockKeyhole, Radio, ShieldCheck } from 'lucide-react'
import { APIError } from '../lib/api'
import { Button } from './ui/button'

interface Props {
  onLogin: (name: string, password: string) => Promise<void>
  pending: boolean
  serviceError?: string
}

export function LoginScreen({ onLogin, pending, serviceError }: Props) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      await onLogin(name, password)
    } catch (reason) {
      setError(reason instanceof APIError ? reason.message : 'Could not sign in. Please try again.')
    }
  }

  return (
    <main className="soft-grid flex min-h-full items-center justify-center overflow-auto bg-slate-50 px-5 py-10">
      <div className="w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_30px_100px_-35px_rgba(15,23,42,.35)]">
        <div className="grid md:grid-cols-[1.05fr_.95fr]">
          <section className="relative overflow-hidden bg-slate-950 p-8 text-white sm:p-12">
            <div className="absolute -right-24 -top-20 size-72 rounded-full bg-brand-500/20 blur-3xl" />
            <div className="absolute -bottom-20 left-12 size-56 rounded-full bg-violet-500/10 blur-3xl" />
            <div className="relative">
              <div className="mb-16 flex items-center gap-3"><div className="flex size-11 items-center justify-center rounded-2xl bg-brand-500 shadow-lg shadow-brand-500/20"><Command className="size-6" /></div><span className="text-xl font-bold tracking-tight">Tacla</span></div>
              <p className="mb-3 text-sm font-semibold uppercase tracking-[.2em] text-brand-300">Your team, in sync</p>
              <h1 className="max-w-md text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl">Conversations that keep work moving.</h1>
              <p className="mt-5 max-w-md text-base leading-7 text-slate-300">A focused home for your organization’s channels, direct conversations, and live IRC activity.</p>
              <div className="mt-12 grid gap-4 text-sm text-slate-300 sm:grid-cols-3 md:grid-cols-1 lg:grid-cols-3">
                {[{ label: 'Live', icon: Radio }, { label: 'Private', icon: ShieldCheck }, { label: 'Offline-ready', icon: Database }].map(({ label, icon: Icon }) => <div key={label} className="flex items-center gap-2"><Icon className="size-4 text-brand-300" /><span>{label}</span></div>)}
              </div>
            </div>
          </section>
          <section className="flex min-h-[560px] flex-col justify-center p-8 sm:p-12">
            <div className="mb-8">
              <div className="mb-5 flex size-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><LockKeyhole className="size-5" /></div>
              <p className="text-sm font-semibold text-brand-600">Welcome back</p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Sign in to Tacla</h2>
              <p className="mt-2 text-sm leading-6 text-slate-500">Use the account created by your Tacla administrator.</p>
            </div>
            <form className="space-y-5" onSubmit={submit}>
              <label className="block"><span className="mb-2 block text-sm font-semibold text-slate-700">Username</span><input autoComplete="username" autoFocus value={name} onChange={(event) => setName(event.target.value)} className="h-12 w-full rounded-xl border border-slate-200 bg-white px-4 text-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100" /></label>
              <label className="block"><span className="mb-2 block text-sm font-semibold text-slate-700">Password</span><input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="h-12 w-full rounded-xl border border-slate-200 bg-white px-4 text-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100" /></label>
              {(error || serviceError) && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error || serviceError}</p>}
              <Button className="h-12 w-full" disabled={pending || !name.trim() || !password}>{pending ? <><LoaderCircle className="size-4 animate-spin" /> Signing in…</> : 'Sign in'}</Button>
            </form>
          </section>
        </div>
      </div>
    </main>
  )
}
