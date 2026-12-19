// The contents list: open beside the text on wide screens, folded above it on phones.
;(function () {
  const toc = document.getElementById('toc')
  const wide = matchMedia('(min-width: 960px)')
  const sync = () => (toc.open = wide.matches)
  sync()
  wide.addEventListener('change', sync)

  const links = [...toc.querySelectorAll('a')]
  links.forEach((a) => a.addEventListener('click', () => wide.matches || (toc.open = false)))

  // Mark the section being read.
  const sections = links.map((a) => document.querySelector(a.hash))
  function mark() {
    let i = sections.findLastIndex((s) => s.getBoundingClientRect().top < 160)
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) i = sections.length - 1
    links.forEach((a, n) => (n === i ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')))
  }
  addEventListener('scroll', mark, { passive: true })
  mark()
})()
