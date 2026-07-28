import * as AvatarPrimitive from '@radix-ui/react-avatar'
import { cn, initials } from '../../lib/utils'

interface AvatarProps {
  name: string
  className?: string
  status?: 'online' | 'away' | 'offline'
}

const colors = ['bg-sky-500', 'bg-indigo-500', 'bg-violet-500', 'bg-emerald-500', 'bg-rose-500', 'bg-amber-500']

export function Avatar({ name, className, status }: AvatarProps) {
  const color = colors[[...name].reduce((total, letter) => total + letter.charCodeAt(0), 0) % colors.length]
  return (
    <span className="relative inline-flex shrink-0">
      <AvatarPrimitive.Root className={cn('inline-flex size-9 overflow-hidden rounded-xl', className)}>
        <AvatarPrimitive.Fallback className={cn('flex size-full items-center justify-center text-xs font-bold text-white', color)}>
          {initials(name)}
        </AvatarPrimitive.Fallback>
      </AvatarPrimitive.Root>
      {status && (
        <span className={cn('absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-white', status === 'online' ? 'bg-emerald-500' : status === 'away' ? 'bg-amber-400' : 'bg-slate-300')} />
      )}
    </span>
  )
}
