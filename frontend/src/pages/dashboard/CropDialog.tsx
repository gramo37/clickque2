import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { Modal } from '../../components/ui'
import { COVER_RATIO, MAX_ZOOM, NO_CROP, type Crop, type Device, type TemplateKey } from '../../lib/design'

/** For an <img className="cropped">. */
export const cropStyle = (c: Crop) => ({ '--crop-x': `${c.x}%`, '--crop-y': `${c.y}%`, '--crop-zoom': c.zoom }) as CSSProperties

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const round = (v: number) => Math.round(v * 100) / 100
const KEYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/** Drag, pinch or zoom a photo inside a frame with the shape of the template's cover. */
export function CropDialog({
  src,
  template,
  device,
  start,
  onClose,
  onApply,
}: {
  src: string
  template: TemplateKey
  device: Device
  start: Crop
  onClose: () => void
  onApply: (crop: Crop) => void
}) {
  const [crop, setCrop] = useState(start)
  const frame = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())

  /** Moves the photo by pixels and zooms about the middle of the frame. */
  function adjust(dx: number, dy: number, zoomBy = 1) {
    const { clientWidth: w, clientHeight: h } = frame.current!
    const { naturalWidth: nw, naturalHeight: nh } = img.current!
    if (!nw || !nh) return // not loaded yet
    const fit = Math.max(w / nw, h / nh) // px per photo px at zoom 1
    setCrop((c) => {
      const zoom = clamp(c.zoom * zoomBy, 1, MAX_ZOOM)
      const along = (pos: number, size: number, box: number, d: number) => {
        const before = size * c.zoom
        const after = size * zoom
        if (after - box < 0.5) return pos // nothing hidden this way, so nothing to move
        const middle = (((before - box) * pos) / 100 + box / 2) / before
        return round(clamp(((middle * after - box / 2 - d) / (after - box)) * 100, 0, 100))
      }
      return { x: along(c.x, nw * fit, w, dx), y: along(c.y, nh * fit, h, dy), zoom: round(zoom) }
    })
  }

  function onMove(e: PointerEvent) {
    const all = pointers.current
    const was = all.get(e.pointerId)
    if (!was) return
    const now = { x: e.clientX, y: e.clientY }
    const other = [...all].find(([id]) => id !== e.pointerId)?.[1]
    all.set(e.pointerId, now)
    // With two fingers, each one moves the photo by half as much.
    const share = other ? 0.5 : 1
    const spread = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other!.x, p.y - other!.y))
    adjust((now.x - was.x) * share, (now.y - was.y) * share, other ? spread(now) / spread(was) : 1)
  }

  const drop = (e: PointerEvent) => pointers.current.delete(e.pointerId)

  function onKeyDown(e: KeyboardEvent) {
    const by = KEYS[e.key]
    if (!by) return
    e.preventDefault()
    adjust(-by[0] * 8, -by[1] * 8) // the frame moves over the photo
  }

  return (
    <Modal title={device === 'phone' ? 'Crop for phones' : 'Crop for desktop'} description="Drag the photo to move it. Use the slider to zoom in." onClose={onClose}>
      <div className="stack">
        <div className="crop-stage">
          <div
            ref={frame}
            className="crop-frame"
            data-shape={template}
            style={{ '--ratio': COVER_RATIO[template][device] } as CSSProperties}
            role="group"
            aria-label="Photo position. Use the arrow keys to move the crop."
            tabIndex={0}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
            }}
            onPointerMove={onMove}
            onPointerUp={drop}
            onPointerCancel={drop}
            onKeyDown={onKeyDown}
          >
            <img ref={img} className="cropped" src={src} alt="" draggable={false} style={cropStyle(crop)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="crop-zoom">Zoom</label>
          <input
            id="crop-zoom"
            type="range"
            className="crop-zoom"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={crop.zoom}
            aria-valuetext={`${Math.round(crop.zoom * 100)}%`}
            onChange={(e) => adjust(0, 0, Number(e.target.value) / crop.zoom)}
          />
          {(template === 'midnight' || template === 'editorial') && <span className="hint">This template fills the screen, so the edges can shift a little on other screen sizes.</span>}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={() => setCrop(NO_CROP)}>
            Reset
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply(crop)}>
            Apply crop
          </button>
        </div>
      </div>
    </Modal>
  )
}
