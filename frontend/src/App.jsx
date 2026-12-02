import { useCallback, useEffect, useState } from 'react'
import AccountPage from './AccountPage.jsx'
import AuthPage from './AuthPage.jsx'
import CheckoutPage from './CheckoutPage.jsx'
import DropCard from './DropCard.jsx'
import Logo from './Logo.jsx'
import OrderPage from './OrderPage.jsx'
import { api } from './api.js'
import { arrange } from './arrange.js'
import { message } from './format.js'

const currentRoute = () => location.hash.replace(/^#\//, '').split('/')

export default function App() {
  const [drops, setDrops] = useState(null)
  const [error, setError] = useState(false)
  const [version, setVersion] = useState(null)
  const [user, setUser] = useState(undefined) // undefined: not known yet, null: visitor
  const [wanted, setWanted] = useState(null)  // { drop, size } chosen before signing in
  const [feedback, setFeedback] = useState({})
  const [busy, setBusy] = useState(false)
  const [route, setRoute] = useState(currentRoute)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(async () => {
    const { ok, data } = await api('GET', 'drops')
    setError(!ok)
    if (ok) setDrops(data)
  }, [])
  const loadUser = useCallback(async () => {
    const { ok, data } = await api('GET', 'account')
    setUser(ok ? data : null)
  }, [])

  useEffect(() => {
    load()
    loadUser()
    api('GET', 'version').then(({ ok, data }) => ok && setVersion(data))
    const clock = setInterval(() => setNow(Date.now()), 1000)
    const poll = setInterval(load, 10000)
    const navigate = () => { setRoute(currentRoute()); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', navigate)
    let pending
    const source = new EventSource('/api/events')
    source.onmessage = () => {
      pending ??= setTimeout(() => { pending = undefined; load() }, 300)
    }
    return () => { clearInterval(clock); clearInterval(poll); clearTimeout(pending); source.close(); window.removeEventListener('hashchange', navigate) }
  }, [load, loadUser])

  async function buy(drop, size, buyer = user) {
    if (!buyer) {
      setWanted({ drop, size })
      location.hash = '#/connexion'
      return
    }
    setBusy(true)
    const { ok, status, data } = await api('POST', `drops/${drop.id}/orders`, { size })
    setBusy(false)
    load()
    if (ok) location.hash = `#/caisse/${data.id}`
    else if (status === 401) {
      setUser(null)
      setWanted({ drop, size })
      location.hash = '#/connexion'
    } else {
      setFeedback({ [drop.id]: message(data.error) })
      location.hash = `#/drop/${drop.id}`
    }
  }
  function signedIn(account) {
    setUser(account)
    if (wanted) buy(wanted.drop, wanted.size, account)
    else location.hash = '#/compte'
    setWanted(null)
  }
  async function logout() {
    await api('POST', 'account/logout')
    setUser(null)
    location.hash = '#/'
  }

  const [page, id, stage] = route
  const isPrivate = ['caisse', 'commande', 'commandes', 'compte'].includes(page)

  function content() {
    if (isPrivate && user === undefined) return <p className="notice">Chargement…</p>
    if (page === 'connexion' || (isPrivate && !user)) return <AuthPage onUser={page === 'connexion' ? signedIn : setUser} waiting={Boolean(wanted)} />
    if (page === 'caisse') return <CheckoutPage key={id} id={id} stage={stage} user={user} now={now} onUserChanged={loadUser} />
    if (page === 'commande') return <OrderPage key={id} id={id} />
    if (isPrivate) return <AccountPage user={user} onUser={setUser} onLogout={logout} />
    if (page === 'drop' && drops) {
      const drop = drops.find((d) => String(d.id) === id)
      return drop ? <DropCard key={drop.id} drop={drop} now={now} onBuy={buy} busy={busy} feedback={feedback[drop.id]} featured /> : <p className="notice">Ce drop n'existe pas.</p>
    }
    const { featured, others, gone } = arrange(drops ?? [], now)
    const card = (d, isFeatured) => <DropCard key={d.id} drop={d} now={now} onBuy={buy} busy={busy} feedback={feedback[d.id]} featured={isFeatured} />
    return (
      <>
        {error && <p className="notice" role="alert">La boutique ne répond pas. Nouvelle tentative…</p>}
        {!drops && !error && <p className="notice">On ouvre les boîtes…</p>}
        {drops?.length === 0 && <p className="notice">Les boîtes sont vides. Le prochain drop s'affichera ici.</p>}
        {featured && card(featured, true)}
        {others.length > 0 && <section className="others"><h2 className="heading">Les autres drops</h2>{others.map((d) => card(d, false))}</section>}
        {gone.length > 0 && (
          <section className="others gone">
            <h2 className="heading">Parties</h2>
            <ul>{gone.map((d) => <li key={d.id}><s>{d.name}</s> <span>{d.stock} paires</span></li>)}</ul>
          </section>
        )}
      </>
    )
  }

  return (
    <>
      {version && version.env !== 'production' && <div className="ribbon">Environnement : {version.env}</div>}
      <header>
        <h1><a href="#/"><Logo /></a></h1>
        <nav aria-label="Compte">
          {user && <a href="#/compte">Mon compte</a>}
          {user === null && <a href="#/connexion">Se connecter</a>}
        </nav>
      </header>
      <main>{content()}</main>
      <footer>{version && `${version.env} · version ${version.version} · commit ${version.commit} · réplique ${version.replica}`}</footer>
    </>
  )
}
