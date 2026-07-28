import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import type { ReactNode } from 'react'

export const DropdownMenu = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger

export function DropdownMenuContent({ children, align = 'end' }: { children: ReactNode; align?: 'start' | 'center' | 'end' }) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content align={align} sideOffset={8} className="z-50 min-w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl outline-none">
        {children}
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Portal>
  )
}

export function DropdownMenuItem({ children, onSelect, danger }: { children: ReactNode; onSelect?: () => void; danger?: boolean }) {
  return <DropdownMenuPrimitive.Item onSelect={onSelect} className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none ${danger ? 'text-red-600 focus:bg-red-50' : 'text-slate-700 focus:bg-slate-100'}`}>{children}</DropdownMenuPrimitive.Item>
}

export function DropdownMenuLabel({ children }: { children: ReactNode }) {
  return <DropdownMenuPrimitive.Label className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-slate-400">{children}</DropdownMenuPrimitive.Label>
}

export const DropdownMenuSeparator = () => <DropdownMenuPrimitive.Separator className="my-1 h-px bg-slate-100" />
