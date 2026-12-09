document.documentElement.classList.add('js')

;(function () {
  const cfg = window.CLICKQUE || {}

  const form = document.getElementById('contact-form')
  const status = document.getElementById('form-status')
  const button = form.querySelector('button[type=submit]')
  const label = button.textContent

  function show(kind, text) {
    status.className = 'form-status ' + kind
    status.textContent = text
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(form))
    for (const k in data) data[k] = String(data[k]).trim() || null
    if (!data.name) return show('error', 'Add your name.'), form.name.focus()
    if (!data.email || !/^\S+@\S+\.\S+$/.test(data.email)) return show('error', 'Add a valid email address.'), form.email.focus()

    button.disabled = true
    button.textContent = 'Sending…'
    show('', '')
    try {
      const res = await fetch((cfg.apiUrl || '') + '/api/public/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) throw new Error()
      form.reset()
      show('success', 'Thanks, we got your enquiry. We will be in touch soon.')
    } catch {
      show('error', 'Your enquiry did not send. Check your connection and try again.')
    } finally {
      button.disabled = false
      button.textContent = label
    }
  })
})()

// The packet: as the prints deal out of the pocket, the order slip counts up to 48.
;(function () {
  const el = document.querySelector('[data-count]')
  if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const target = Number(el.dataset.count)
  const start = performance.now() + 150
  const duration = 800
  el.textContent = '0'
  function tick(now) {
    const t = Math.min(Math.max((now - start) / duration, 0), 1)
    el.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))))
    if (t < 1) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})()

// The contact sheet: a whole event in small frames, with one guest's frame circled in grease pencil.
;(function () {
  const grid = document.getElementById('sheet-grid')
  if (!grid) return
  const sheet = grid.parentElement
  const pen = sheet.querySelector('.grease')
  // Other guests fill the sheet; the one circled frame is Priya's.
  const photos = ['g1', 'g2', 'g3', 'g4', 'g5', 'g3', 'g1', 'g5', 'g2', 'g4', 'p6']
  const count = 80
  const hitIndex = 23
  for (let n = 0; n < count; n++) {
    const s = document.createElement('span')
    // Shift the cycle every row so neighbours rarely repeat.
    const name = n === hitIndex ? 'p1' : photos[(n * 3 + Math.floor(n / 10)) % photos.length]
    s.style.backgroundImage = `url(img/${name}-s.jpg)`
    if (n === hitIndex) s.className = 'hit'
    grid.appendChild(s)
  }

  function placePen() {
    const hit = grid.children[hitIndex]
    if (!hit) return
    const pad = hit.offsetWidth * 0.5
    pen.style.left = hit.offsetLeft - pad + 'px'
    pen.style.top = hit.offsetTop - pad * 0.8 + 'px'
    pen.style.width = hit.offsetWidth + pad * 2 + 'px'
    pen.style.height = hit.offsetHeight + pad * 1.6 + 'px'
  }
  placePen()
  addEventListener('resize', placePen)

  if (!('IntersectionObserver' in window)) return sheet.classList.add('in')
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        sheet.classList.add('in')
        io.disconnect()
      }
    },
    { threshold: 0.4 },
  )
  io.observe(sheet)
})()
