// The event demo: the whole wedding, or only the photos one guest is in.
;(function () {
  const stage = document.getElementById('stage')
  const wall = document.getElementById('wall')
  const count = document.getElementById('event-count')
  const buttons = stage.querySelectorAll('[data-show]')

  const others = ['g1', 'g2', 'g3', 'g4', 'g5']
  const hits = { 3: 'p1', 8: 'p3', 14: 'p6', 21: 'p2', 25: 'p4', 36: 'p7', 42: 'p5', 49: 'p3' }
  for (let n = 0; n < (innerWidth < 900 ? 30 : 50); n++) {
    const tile = document.createElement('span')
    // Shift the cycle every row so neighbours rarely repeat.
    const name = hits[n] || others[(n * 2 + Math.floor(n / 10)) % others.length]
    tile.style.backgroundImage = `url(/img/${name}-s.jpg)`
    if (hits[n]) tile.className = 'hit'
    wall.appendChild(tile)
  }

  function show(view) {
    stage.dataset.view = view
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === view)))
    count.textContent = view === 'mine' ? '48 of 3,214 photos match Priya' : '3,214 photos'
  }

  let auto
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      clearTimeout(auto)
      show(b.dataset.show)
    }),
  )

  // Play the search once on load. Without motion the result simply stays on screen.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  show('all')
  auto = setTimeout(() => show('mine'), 1800)
})()

// The shared folder: file names nobody can search.
;(function () {
  const folder = document.getElementById('folder')
  for (let n = 0; n < 20; n++) {
    const file = document.createElement('span')
    const thumb = document.createElement('i')
    thumb.style.backgroundImage = `url(/img/g${(n * 3) % 5 + 1}-s.jpg)`
    file.append(thumb, `DSC_${4512 + n}.jpg`)
    folder.appendChild(file)
  }
})()

// The branding demo: the sample gallery takes the chosen studio colour.
;(function () {
  const demo = document.getElementById('studio-demo')
  const buttons = demo.querySelectorAll('.swatches button')
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      demo.style.setProperty('--studio', b.style.getPropertyValue('--swatch'))
      buttons.forEach((o) => o.setAttribute('aria-pressed', String(o === b)))
    }),
  )
})()

// Monthly or yearly prices for Solo and Studio. The plan links carry the choice to sign-up.
;(function () {
  const plans = document.getElementById('plans')
  const buttons = document.querySelectorAll('#billing button')
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      const billing = b.dataset.billing
      buttons.forEach((o) => o.setAttribute('aria-pressed', String(o === b)))
      plans.querySelectorAll('[data-price]').forEach((p) => (p.hidden = p.dataset.price !== billing))
      plans.querySelectorAll('[data-plan]').forEach((a) => {
        const url = new URL(a.href)
        url.searchParams.set('billing', billing)
        a.href = url
      })
    }),
  )
})()
