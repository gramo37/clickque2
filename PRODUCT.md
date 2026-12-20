# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: wedding and event photographers in India, often small studios, who deliver thousands of photos per event. Today they hand over a Google Drive link and field "send me just my photos" requests from guests for weeks afterwards.

Also: individuals sharing photos of their own event. They have no brand and take no bookings, so nothing on their pages may mention a studio or offer one.

Secondary (never the buyer): wedding guests on their phones, usually reached through a QR card at the venue or a link in the family WhatsApp group.

## Product Purpose

ClickQue lets a photographer upload an event once and share one QR or link. Each guest takes a selfie and gets only the photos they appear in, on a gallery carrying the photographer's own branding, with a Book button that turns guests into enquiries.

Success on the marketing site (clickque.app): a photographer creates a free account.

## Positioning

- Guests need nothing: no app, no account, no Google, Instagram or WhatsApp sign-in. Selfie in, photos out.
- The gallery is the photographer's brand, not ClickQue's, and every guest page carries a way to book the photographer.
- Face matching runs on ClickQue's own servers; selfies are used once and not stored.

## Operating Context

- Indian weddings: multi-day events, hundreds of guests, 1,000 to 5,000+ photos per event, QR cards on tables, links forwarded in family WhatsApp groups.
- Photographers upload whole folders from a laptop after the event; guests open the link on phones.
- Photographers create their own account at app.clickque.app/signup. The founder can also add them, and sets paid plans by hand after payment.

## Capabilities and Constraints

Shipped: bulk upload to a bucket per event, QR and link per bucket, selfie matching with photos appearing progressively, full-resolution downloads, photographer branding (logo, colour, contacts), studio or individual accounts, six guest page templates with a visual editor, guest booking requests on the photographer dashboard, links that expire on schedule, admin-set limits per photographer.

Not shipped yet (say "coming soon" if shown at all): reel generated from a guest's photos with the studio's branding at the end; email notifications to photographers.

Offer (confirmed by the founder, 2026-12-18): a new account gets a free trial of one event, up to 1,000 photos or 10 GB, with a gallery link that works for 30 days from the first upload. Public prices: Single event ₹499 (50 GB, online 60 days from the first upload; changed from 3 months on 2026-12-20), Solo ₹599 per month or ₹4,999 per year (100 GB), Studio ₹1,199 per month or ₹9,999 per year (300 GB). They are in `clickque.app/index.html`, `backend/app/plans.py` and `frontend/src/lib/plans.ts`. Plans are set up by hand and do not renew automatically.

## Brand Commitments

- Name: ClickQue.
- Mark: dark rounded tile with an amber (#e8a33d) shutter button and lens ring and a cream check; in dark mode the tile and check swap. Source: `frontend/public/favicon.svg`.
- Voice: plain and short, sentence case, no exclamation marks, no jargon.

## Evidence on Hand

None yet: no testimonials, customers, event counts, or real event photos. Use generated or stock wedding imagery labelled as sample material, and list it for replacement once real events run. Never invent testimonials, customer names, metrics, or press.

## Product Principles

1. Guests should never have to work to get their photos.
2. Every photo delivered markets the photographer, not ClickQue.
3. Privacy is a feature: selfies are not kept, galleries expire.
4. Show the mechanism working rather than describing it.

## Accessibility & Inclusion

Mobile-first (most photographers and all guests browse on phones), touch targets of at least 44px, respects reduced motion, works in light and dark mode.
