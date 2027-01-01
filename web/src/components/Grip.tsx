import { useRef, useState } from 'react'

interface Props {
  side: 'left' | 'right'
  label: string
  /** The panel is below the map instead of beside it, so it changes height. */
  below?: boolean
  /** Null resets it. */
  onSize: (pixels: number | null) => void
}

/** The edge of a panel, to drag it wider or narrower. styles.css keeps the size within its limits. */
export function Grip({ side, label, below = false, onSize }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState(false)
  const panel = () => ref.current!.parentElement!.querySelector(side === 'left' ? '.habits-left' : '.habits-right')!.getBoundingClientRect()
  return (
    <div
      ref={ref}
      className="grip"
      data-side={side}
      data-held={held || undefined}
      role="separator"
      aria-orientation={below ? 'horizontal' : 'vertical'}
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        setHeld(true)
      }}
      onPointerMove={(e) => {
        if (!held) return
        const box = panel()
        onSize(below ? box.bottom - e.clientY : side === 'left' ? e.clientX - box.left : box.right - e.clientX)
      }}
      onLostPointerCapture={() => setHeld(false)}
      onDoubleClick={() => onSize(null)}
      onKeyDown={(e) => {
        const towards = { ArrowLeft: -20, ArrowUp: -20, ArrowRight: 20, ArrowDown: 20 }[e.key]
        if (!towards) return
        e.preventDefault()
        const box = panel()
        onSize((below ? box.height : box.width) + (side === 'left' ? towards : -towards))
      }}
    />
  )
}
