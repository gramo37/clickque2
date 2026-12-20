/** A guest page design. The server checks it against backend/app/schemas.py (Design): change both together. */
export type TemplateKey = 'classic' | 'marigold' | 'palace' | 'editorial' | 'midnight' | 'letter'

export type Section =
  | { kind: 'note'; id: string; title: string; text: string }
  | { kind: 'details'; id: string; title: string; rows: { label: string; text: string }[] }
  | { kind: 'photos'; id: string; title: string; photo_ids: number[] }

/** Which part of a photo its frame shows. x and y work like CSS object-position (0 to 100), so any frame shape stays filled. */
export interface Crop {
  x: number
  y: number
  /** 1: as much of the photo as the frame can hold. */
  zoom: number
}

export interface Design {
  template: TemplateKey
  /** Null: the template's own color. */
  accent: string | null
  /** Null: the event's name. */
  heading: string | null
  /** Null: DEFAULT_MESSAGE. */
  message: string | null
  cover_photo_id: number | null
  cover_crop: Crop
  /** Null: phones show cover_photo_id too. */
  phone_cover_photo_id: number | null
  /** For either photo: the frame on phones has its own shape. */
  phone_cover_crop: Crop
  show_date: boolean
  show_count: boolean
  /** A studio's booking buttons and contacts, or "Shared by" for an individual. */
  show_owner: boolean
  sections: Section[]
}

export const DEFAULT_MESSAGE = 'Take a selfie to find the photos you are in.'
export const MAX_SECTIONS = 10
export const MAX_ROWS = 12
export const MAX_STRIP_PHOTOS = 8

/** Drawn in pages/guest/templates.css, colored in styles/tokens.css. */
export const TEMPLATES: { key: TemplateKey; name: string; mood: string }[] = [
  { key: 'classic', name: 'Classic', mood: 'Plain and quick, for any event' },
  { key: 'marigold', name: 'Marigold', mood: 'Haldi, mehndi and sangeet' },
  { key: 'palace', name: 'Palace', mood: 'Weddings with an arched portrait' },
  { key: 'editorial', name: 'Editorial', mood: 'Big type, magazine layout' },
  { key: 'midnight', name: 'Midnight', mood: 'Receptions and parties' },
  { key: 'letter', name: 'Letter', mood: 'A card, for small gatherings' },
]

export type Device = 'desktop' | 'phone'
export const NO_CROP: Crop = { x: 50, y: 50, zoom: 1 }
export const MAX_ZOOM = 3

/** Width / height of each template's cover, for the crop tool. Keep in step with .guest-cover in templates.css.
    Editorial and Midnight also depend on the screen's height, so theirs are typical. */
export const COVER_RATIO: Record<TemplateKey, Record<Device, number>> = {
  classic: { desktop: 3 / 2, phone: 3 / 2 },
  marigold: { desktop: 1, phone: 1 },
  palace: { desktop: 3 / 4, phone: 3 / 4 },
  editorial: { desktop: 4 / 5, phone: 4 / 5 },
  midnight: { desktop: 5 / 2, phone: 3 / 4 },
  letter: { desktop: 3 / 2, phone: 3 / 2 },
}

const newId = () => Math.random().toString(36).slice(2, 10)

export function newSection(kind: Section['kind']): Section {
  const id = newId()
  if (kind === 'note') return { kind, id, title: 'A note from us', text: 'Thank you for celebrating with us.' }
  if (kind === 'details') return { kind, id, title: 'The celebrations', rows: [{ label: 'Reception', text: '7 pm, Grand Hall' }] }
  return { kind, id, title: 'A few favorites', photo_ids: [] }
}

/* ---------- Messages between the editor and its preview frame ---------- */

/** What a click in the preview can open in the editor: a fixed field, or a section by id. */
export type EditTarget = 'heading' | 'message' | 'cover' | 'owner' | `section:${string}`
export const PREVIEW_PATH = '/design-preview'
export const MSG_EVENT = 'clickque:preview-event'
export const MSG_READY = 'clickque:preview-ready'
export const MSG_EDIT = 'clickque:preview-edit'
