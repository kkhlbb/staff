import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

export type FloatingCompareViewKind = 'model' | 'drawing'

export interface FloatingCompareWindowProps {
  readonly viewKind: FloatingCompareViewKind
  readonly onDock: () => void
  readonly onSwap?: () => void
  readonly children: ReactNode
}

/**
 * Draggable, resizable, dockable independent comparison window inside the workbench stage.
 * Allows popping out either the 3D Model view or 2D Engineering Drawing view to compare
 * side-by-side with the main full-bleed viewport without a fixed split-pane mode.
 */
export function FloatingCompareWindow({
  viewKind,
  onDock,
  onSwap,
  children,
}: FloatingCompareWindowProps) {
  const [position, setPosition] = useState<{ readonly x: number; readonly y: number }>({
    x: 20,
    y: 48,
  })
  const [isDragging, setIsDragging] = useState(false)
  const dragStateRef = useRef<{
    startX: number
    startY: number
    origX: number
    origY: number
  } | null>(null)
  const windowRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!isDragging) return
    const handleMove = (event: PointerEvent) => {
      const drag = dragStateRef.current
      if (!drag) return
      const parent = windowRef.current?.parentElement
      const parentRect = parent?.getBoundingClientRect()
      const winRect = windowRef.current?.getBoundingClientRect()
      const maxX =
        parentRect && winRect && parentRect.width > 0 && winRect.width > 0
          ? Math.max(8, parentRect.width - Math.min(winRect.width, parentRect.width) - 8)
          : 560
      const maxY =
        parentRect && winRect && parentRect.height > 0 && winRect.height > 0
          ? Math.max(8, parentRect.height - Math.min(winRect.height, parentRect.height) - 8)
          : 360
      const nextX = Math.max(8, Math.min(maxX, drag.origX + (event.clientX - drag.startX)))
      const nextY = Math.max(8, Math.min(maxY, drag.origY + (event.clientY - drag.startY)))
      setPosition({ x: Math.round(nextX), y: Math.round(nextY) })
    }
    const handleUp = () => {
      dragStateRef.current = null
      setIsDragging(false)
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleUp)
    }
  }, [isDragging])

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button')) return
    event.preventDefault()
    dragStateRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      origX: position.x,
      origY: position.y,
    }
    setIsDragging(true)
  }

  const titleText =
    viewKind === 'model' ? '3D 模型 · 独立对比窗口' : '工程图 · 独立对比窗口'

  return (
    <div
      ref={windowRef}
      className={`pa-floating-compare ${viewKind === 'drawing' ? 'pa-floating-compare-drawing' : 'pa-floating-compare-model'} ${isDragging ? 'dragging' : ''}`}
      style={{ left: `${position.x}px`, top: `${position.y}px` }}
      role="dialog"
      aria-label={titleText}
      data-testid="floating-compare-window"
      data-floating-view={viewKind}
    >
      <div
        className="pa-floating-compare-bar"
        data-testid="floating-compare-drag-handle"
        onPointerDown={handleHeaderPointerDown}
      >
        <span className="pa-floating-compare-title">{titleText}</span>
        <div className="pa-floating-compare-actions">
          {onSwap ? (
            <button
              type="button"
              className="pa-floating-compare-btn"
              data-testid="floating-compare-swap-btn"
              title="与主画布互换视图"
              onClick={onSwap}
            >
              互换
            </button>
          ) : null}
          <button
            type="button"
            className="pa-floating-compare-btn pa-floating-compare-dock-btn"
            data-testid="floating-compare-dock-btn"
            title="归位到主视图"
            onClick={onDock}
          >
            归位
          </button>
        </div>
      </div>
      <div className="pa-floating-compare-body" data-testid="floating-compare-body">
        {children}
      </div>
    </div>
  )
}
