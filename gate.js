// The page in front of the game. It shows how to put the game on the home screen, asks for the password, and waits until everything has been loaded.
// After that the service worker (sw.js) shows the game itself at this address, and nobody sees this page again, unless there is a new password (?password).
const TEXTS = {
  home: 'First put this on your home screen. There it fills the whole screen, and what you save stays.',
  steps: ['Tap the Share button, a square with an arrow. It may be behind ···', 'Choose “Add to Home Screen”.', 'Open it from there.'],
  here: 'Play here anyway',
  password: 'Password', open: 'Open', wrong: 'That is not it. Please try again.',
  back: 'Back to the game',
  loading: 'Opening', failed: 'Not everything has arrived.', again: 'Try again',
  old: 'This browser cannot open the game. Please use Safari or Chrome, not a private window.',
}
const main = document.querySelector('main')
const make = (tag, text = '', more = {}) => Object.assign(document.createElement(tag), { textContent: text }, more)
const show = (...parts) => main.replaceChildren(...parts)
const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0))
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' }, asked = location.search === '?password' // the game is there and has led here
const lockOfNow = async () => (await fetch('lock.json', { cache: 'no-store', signal: AbortSignal.timeout(20_000) })).json()

/** Does something with the drawer in which the browser keeps the key. */
const drawer = (mode, act) => new Promise((done, fail) => {
  const open = indexedDB.open('tower', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('keys')
  open.onerror = () => fail(open.error)
  open.onsuccess = () => {
    const work = open.result.transaction('keys', mode), asked = act(work.objectStore('keys'))
    work.oncomplete = () => { open.result.close(); done(asked.result) }
    work.onerror = work.onabort = () => fail(work.error)
  }
})

/** The private key, if the password is right. A phone likes to begin with a capital letter and to end with a space. */
async function keyFor(password) {
  const { rounds, salt, iv, sealedKey } = await lockOfNow(), { subtle } = crypto
  const typed = await subtle.importKey('raw', new TextEncoder().encode(password.toLowerCase().trim().split(/[\s-]+/).join(' ')), 'PBKDF2', false, ['deriveKey'])
  const lock = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: rounds }, typed, { name: 'AES-GCM', length: 256 }, false, ['unwrapKey'])
  return subtle.unwrapKey('pkcs8', bytes(sealedKey), lock, { name: 'AES-GCM', iv: bytes(iv) }, RSA, false, ['decrypt'])
    .catch(error => { if (error.name === 'OperationError') return null; throw error })
}

/** Whether this key still opens what is online. After a new password it does not. */
async function fits(key) {
  const { subtle } = crypto, forAll = await subtle.importKey('spki', bytes((await lockOfNow()).publicKey), RSA, false, ['encrypt'])
  return subtle.decrypt(RSA, key, await subtle.encrypt(RSA, forAll, new Uint8Array(1))).then(() => true, () => false)
}

function askToPutItHome() {
  const steps = make('ol')
  steps.append(...TEXTS.steps.map(s => make('li', s)))
  show(make('p', TEXTS.home), steps, make('button', TEXTS.here, { className: 'quiet', onclick: askForThePassword }))
}

function askForThePassword() {
  const form = make('form'), field = make('input', '', { type: 'text', name: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, required: true, placeholder: TEXTS.password })
  const wrong = make('p', TEXTS.wrong, { hidden: true })
  field.setAttribute('aria-label', TEXTS.password)
  field.setAttribute('autocorrect', 'off')
  wrong.setAttribute('role', 'alert')
  form.append(field, make('button', TEXTS.open))
  if (asked) form.append(make('button', TEXTS.back, { type: 'button', className: 'quiet', onclick: () => location.replace('./') }))
  form.onsubmit = async e => {
    e.preventDefault()
    wrong.hidden = true
    try {
      const key = await keyFor(field.value)
      if (!key) { wrong.hidden = false; return field.select() }
      await drawer('readwrite', keys => keys.put(key, 'key'))
      await load()
    } catch (error) { failed(error) }
  }
  show(form, wrong)
  field.focus()
}

function failed(error) {
  console.error(error)
  const text = make('p', TEXTS.failed)
  text.setAttribute('role', 'alert')
  show(text, make('button', TEXTS.again, { onclick: () => location.reload() }))
}

/** The service worker loads and opens everything. Then the same address shows the game. */
async function load() {
  const bar = make('div', '', { className: 'bar' }), filled = make('i')
  bar.append(filled)
  bar.setAttribute('role', 'progressbar')
  bar.setAttribute('aria-label', TEXTS.loading)
  show(make('p', TEXTS.loading), bar)
  const { serviceWorker } = navigator, there = await serviceWorker.register('sw.js', { updateViaCache: 'none' })
  if (there.active) await there.update() // registering again does not look for a newer one
  const worker = there.installing ?? there.waiting
  await new Promise((done, fail) => {
    const stop = async () => { if (!asked) await there.unregister(); fail(new Error('the service worker gave up')) }
    serviceWorker.onmessage = ({ data: { share, failed } }) => {
      if (failed) return stop()
      if (!share) return
      filled.style.transform = `scaleX(${share})`
      bar.setAttribute('aria-valuenow', String(Math.round(share * 100)))
      if (!worker && share === 1) done()
    }
    // it is there, but its files are not: the browser has thrown them away
    if (!worker) return there.active.postMessage('load')
    const look = () => {
      if (worker.state === 'activated') done()
      else if (worker.state === 'redundant') stop()
    }
    worker.onstatechange = look
    look()
  })
  if (asked) location.replace('./')
  else location.reload()
}

const home = navigator.standalone || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
if (!navigator.serviceWorker || !crypto.subtle || !window.indexedDB) show(make('p', TEXTS.old))
else drawer('readonly', keys => keys.get('key')).then(
  async key => {
    if (asked) return askForThePassword()
    if (key) try { return await fits(key) ? await load() : askForThePassword() } catch (error) { return failed(error) }
    return /iPhone|iPad/.test(navigator.userAgent) && !home ? askToPutItHome() : askForThePassword()
  },
  () => show(make('p', TEXTS.old)),
)
