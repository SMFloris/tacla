import { Hash, Menu } from 'lucide-react'
import { useUIStore } from '../store/ui-store'
import { Button } from './ui/button'

export function EmptyChannel() {
  const setMobileSidebarOpen = useUIStore((state) => state.setMobileSidebarOpen)
  return (
    <section className="flex min-w-0 flex-1 flex-col bg-white">
      <header className="flex h-16 items-center border-b border-slate-200 px-4"><Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMobileSidebarOpen(true)}><Menu className="size-5" /></Button></header>
      <div className="soft-grid flex flex-1 items-center justify-center bg-slate-50 p-8 text-center"><div><div className="mx-auto flex size-16 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-300 shadow-sm"><Hash className="size-8" /></div><h2 className="mt-5 text-xl font-bold text-slate-800">Choose a conversation</h2><p className="mt-2 text-sm text-slate-500">Select a channel or direct message from the sidebar.</p></div></div>
    </section>
  )
}
