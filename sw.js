const VERSION = 'e79bb3db', KEY = 'SeTtPhGzvAevEtDgP3shS1J7sMpy+5l75gcu0aHV6SX8Tin2mkcFmoVbW4usgbBF6JBm9K5kypx2nVkJS3snsRH9sOid4CBJTpx7vMhdMF2ABoW0czrwCgl4A2lWSD+Q8b3xPzRRJvdBsl4+2L6fYsiI5ZYVE7+TkLV8NIzGzxq0r/DmuXL4Qj7Z6Jzj/38BS36TmmAIYxBEeAxUG5lvEZRHOYQbPCP8ULqky8iO7nLulT/R8VaNvRXrcfPCdK934qV3SUaZ6DlxH1LuI74WCbsm2Z97H3dILWpsZR5JDsfw2jGNpBFgnXhd+02FKoBFry8BoKbfInxXL7fqnAXbydVndSmJ+2ZBOy3wuhqAmBWeLSXnCwH7+XjKINq7bjcbpPxTc+0sQfLFmbOCbY3yPs23l8BppQ+M+VgshVKpZ2onUduzDruB9sQCMMNQSG4GkrrQO+R1LRTkmUWYqizwgPYA1BWAWlZVxoL9S5pffRoRX1qQI9AVs8TLe4QvE2Y6' // written by seal.ts
// Makes the game work without a connection. It loads the locked files, opens them with the key that the password page has left in the browser, and
// keeps them. A new version counts only once all of it is there. Then it takes over at once: a phone may never really close a game, so waiting for that could last
// for ever. The page that is open notices nothing, it still finds the files it knows, until it begins anew by itself at a good moment (src/news.ts).
// After a new password it cannot be opened: the version that is there goes on, and the game leads to the password page (?password).
const NAME = `tower-${VERSION}`, HOME = self.registration.scope
const OLD = `${HOME}older-versions` // a note in the cache: which other caches were there when this version took over
const SILENCE = 20_000 // so long without a single byte of any file means the connection is gone
const KEPT = /^(assets|[a-z]+-[0-9a-f]{8})\// // the contents of these files never change, a new version has new names

const keyOfThisBrowser = () => new Promise((done, fail) => {
  const open = indexedDB.open('tower', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('keys')
  open.onerror = () => fail(open.error)
  open.onsuccess = () => {
    const get = open.result.transaction('keys').objectStore('keys').get('key')
    get.onerror = () => fail(get.error)
    get.onsuccess = () => { open.result.close(); get.result ? done(get.result) : fail(new Error('no key')) }
  }
})

const tell = async message => { for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(message) }

async function loadAll() {
  const { subtle } = crypto, sealed = Uint8Array.from(atob(KEY), c => c.charCodeAt(0))
  const raw = await subtle.decrypt({ name: 'RSA-OAEP' }, await keyOfThisBrowser(), sealed).catch(async error => { await tell({ locked: true }); throw error }) // there is a new password
  const key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']), stop = new AbortController()
  let silence
  const alive = () => { clearTimeout(silence); silence = setTimeout(() => stop.abort(new Error('nothing arrives any more')), SILENCE) }
  const fetched = async name => {
    const answer = await fetch(`${HOME}${VERSION}/${name}`, { cache: 'reload', signal: stop.signal })
    if (!answer.ok) throw new Error(`${name}: ${answer.status}`)
    const parts = [], reader = answer.body.getReader()
    for (let part; !(part = await reader.read()).done; parts.push(part.value)) alive()
    const all = await new Blob(parts).arrayBuffer()
    return subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12))
  }
  alive()
  const list = JSON.parse(new TextDecoder().decode(await fetched('list'))), whole = list.reduce((n, f) => n + f.size, 0), cache = await caches.open(NAME)
  let have = 0
  try {
    await Promise.all(list.map(async ({ path, type, size }, i) => {
      const there = KEPT.test(path) && (await caches.match(HOME + path))
      await cache.put(HOME + path, there || new Response(await fetched(i), { headers: { 'content-type': type } }))
      have += size
      if (have < whole) await tell({ share: have / whole })
    }))
  } catch (error) {
    stop.abort(error) // the others must not slow down the next attempt
    throw error
  } finally { clearTimeout(silence) }
  await tell({ share: 1 })
}

addEventListener('install', e => e.waitUntil(loadAll().then(() => self.skipWaiting(), async error => { await tell({ failed: true }); throw error })))
addEventListener('message', e => e.waitUntil(e.data.here ? (e.data.here === VERSION ? tidy() : wake(e.source)) : loadAll().catch(() => tell({ failed: true })))) // the game says which version it is, the password page asks for files
addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(n => n.startsWith('tower-') && n !== NAME), cache = await caches.open(NAME)
  await cache.put(OLD, new Response(JSON.stringify(old)))
  for (const page of await self.clients.matchAll({ type: 'window' })) void wake(page)
})()))

/** Tells a page that a newer version is here. One from before 27 December 2026 does not understand that and does not answer: it is opened anew. */
async function wake(page) {
  const { port1, port2 } = new MessageChannel()
  const knows = await new Promise(done => { port1.onmessage = () => done(true); setTimeout(done, 5000); page.postMessage({ newer: true }, [port2]) })
  if (!knows) await page.navigate(page.url).catch(() => {}) // it may be gone
}

/** Once a page is of this version nobody needs the files of the older ones. Another one that is just being loaded stays. */
async function tidy() {
  const cache = await caches.open(NAME), old = await cache.match(OLD)
  if (!old) return
  await Promise.all((await old.json()).map(n => caches.delete(n)))
  await cache.delete(OLD)
}
addEventListener('fetch', e => {
  const { origin, pathname, search } = new URL(e.request.url), url = origin + pathname
  if (e.request.method !== 'GET' || !url.startsWith(HOME)) return
  const kept = async () => await (await caches.open(NAME)).match(url === HOME ? `${HOME}index.html` : url) ?? (url === HOME ? undefined : caches.match(url)) // a page of the version before
  if (url === HOME && search === '?password') return e.respondWith(fetch(e.request).catch(kept)) // the password page itself, after a new password
  e.respondWith(kept().then(there => there ?? fetch(e.request)))
})
