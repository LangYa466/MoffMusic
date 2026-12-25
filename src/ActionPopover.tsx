import { useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'

type Props = {
  trigger: ButtonHTMLAttributes<HTMLButtonElement>
  label: string
  className: string
  menu?: boolean
  children: (close: () => void) => ReactNode
}

export function ActionPopover({ trigger, label, className, menu, children }: Props) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const initialFocus = useRef<'first' | 'last' | null>(null)
  const [open, setOpen] = useState(false)
  const role = menu ? 'menu' : 'dialog'

  function close() {
    panel.current?.hidePopover()
    button.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (!open) return
    const el = panel.current!
    const anchor = button.current!
    const position = () => {
      const rect = anchor.getBoundingClientRect()
      const below = rect.bottom + el.offsetHeight + 12 <= innerHeight
      const top = below ? rect.bottom + 4 : rect.top - el.offsetHeight - 4
      const left = anchor.closest('aside') ? rect.left : rect.right - el.offsetWidth
      el.style.left = `${Math.max(8, Math.min(left, innerWidth - el.offsetWidth - 8))}px`
      el.style.top = `${Math.max(8, Math.min(top, innerHeight - el.offsetHeight - 8))}px`
      el.style.setProperty('--origin-y', below ? 'top' : 'bottom')
    }
    function dismiss(event: Event) {
      if (event.target instanceof Node && !el.contains(event.target)) el.hidePopover()
    }
    position()
    if (initialFocus.current) {
      const items = el.querySelectorAll<HTMLElement>('button:enabled,a[href]')
      items[initialFocus.current === 'last' ? items.length - 1 : 0]?.focus({ preventScroll: true })
      initialFocus.current = null
    }
    const observer = new ResizeObserver(position)
    observer.observe(el)
    window.addEventListener('resize', position)
    document.addEventListener('scroll', dismiss, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', dismiss, true)
    }
  }, [open])

  return (
    <>
      <button
        {...trigger}
        ref={button}
        popoverTarget={id}
        aria-controls={id}
        aria-expanded={open}
        aria-haspopup={role}
        onClick={(event) => {
          initialFocus.current = event.detail ? null : 'first'
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          initialFocus.current = event.key === 'ArrowUp' ? 'last' : 'first'
          panel.current?.showPopover()
        }}
      />
      <div
        ref={panel}
        id={id}
        role={role}
        popover="auto"
        className={className}
        aria-label={label}
        onToggle={(event) => setOpen(event.newState === 'open')}
        onBlur={(event) => {
          if (
            event.relatedTarget &&
            event.relatedTarget !== button.current &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            panel.current?.hidePopover()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
          }
          if (!menu) return
          if (event.key === 'Tab') close()
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:enabled,a[href]'))
          const current = items.indexOf(document.activeElement as HTMLElement)
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? items.length - 1
                : current + (event.key === 'ArrowUp' ? -1 : 1)
          items[(next + items.length) % items.length]?.focus()
        }}
        onClick={menu ? close : undefined}
      >
        {open && children(close)}
      </div>
    </>
  )
}
