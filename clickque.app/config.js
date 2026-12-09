// On clickque.app talk to production; anywhere else (local preview) to the dev servers.
window.CLICKQUE = /(^|\.)clickque\.app$/.test(location.hostname)
  ? { apiUrl: 'https://api.clickque.app' }
  : { apiUrl: 'http://localhost:8000' }
