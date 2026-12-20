import { useEffect, useState } from 'react'
import { MSG_EDIT, MSG_EVENT, MSG_READY } from '../../lib/design'
import type { GuestEvent } from '../../lib/types'
import { canBook, GuestFooter, GuestFrame, GuestHeader, GuestHero, GuestSections, StudioCard } from './GuestHome'

const nothing = () => {}

/** The guest page inside the design editor's frame. It is sent the event to draw, and reports what was clicked. */
export default function DesignPreview() {
  const [event, setEvent] = useState<GuestEvent | null>(null)
  const [show, setShow] = useState<string | null>(null)

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent || e.data?.type !== MSG_EVENT) return
      setEvent(e.data.event)
      setShow(e.data.show)
    }
    window.addEventListener('message', onMessage)
    window.parent.postMessage({ type: MSG_READY }, window.location.origin)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  // Bring the part being edited into view.
  useEffect(() => {
    if (show) document.querySelector(`[data-edit="${CSS.escape(show)}"]`)?.scrollIntoView({ block: 'center' })
  }, [show])

  if (!event) return null
  return (
    <div
      className="guest-preview"
      onClickCapture={(e) => {
        e.preventDefault() // links and buttons do nothing here
        e.stopPropagation()
        const target = (e.target as HTMLElement).closest<HTMLElement>('[data-edit]')?.dataset.edit
        if (target) window.parent.postMessage({ type: MSG_EDIT, target }, window.location.origin)
      }}
    >
      <GuestFrame event={event}>
        <GuestHeader event={event} onBook={nothing} showName={false} />
        <GuestHero event={event} error={null} onSelfie={nothing} onUpload={nothing} />
        <main className="guest-wrap guest-main">
          <GuestSections event={event} />
          {canBook(event) && <StudioCard b={event.branding} onBook={nothing} />}
        </main>
        <GuestFooter event={event} onBook={nothing} />
      </GuestFrame>
    </div>
  )
}
