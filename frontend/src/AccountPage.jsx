import { useEffect, useState } from 'react'
import AddressFields, { emptyAddress } from './AddressFields.jsx'
import Field from './Field.jsx'
import { api } from './api.js'
import { STATUS, message, price } from './format.js'

function Orders() {
  const [orders, setOrders] = useState(null)
  useEffect(() => { api('GET', 'orders').then(({ ok, data }) => setOrders(ok ? data : [])) }, [])
  if (!orders) return <p>Chargement…</p>
  if (orders.length === 0) return <p>Aucune commande. <a href="#/">Voir les drops</a></p>
  const active = (o) => o.status === 'reserved' || o.status === 'pending'
  return (
    <ul className="orders">
      {orders.map((o) => (
        <li key={o.id}>
          <a href={active(o) ? `#/caisse/${o.id}` : `#/commande/${o.id}`}>{o.drop_name}</a>
          <span>n° {o.number}</span>
          <span>{price(o.price_cents + (o.shipping_cents ?? 0))}</span>
          <strong>{STATUS[o.status]}</strong>
        </li>
      ))}
    </ul>
  )
}

export default function AccountPage({ user, onUser, onLogout }) {
  const [address, setAddress] = useState(() => emptyAddress(user))
  const [passwords, setPasswords] = useState({ current: '', password: '' })
  const [result, setResult] = useState({})

  async function saveAddress(e) {
    e.preventDefault()
    const { ok, data } = await api('PUT', 'account/address', address)
    setResult({ form: 'address', ok, data })
    if (ok) onUser(data)
  }
  async function changePassword(e) {
    e.preventDefault()
    const { ok, data } = await api('PUT', 'account/password', passwords)
    setResult({ form: 'password', ok, data })
    if (ok) setPasswords({ current: '', password: '' })
  }
  const feedback = (form, done) => result.form === form && <p className="alert" role="status">{result.ok ? done : message(result.data.error)}</p>
  const bind = (name) => ({ value: passwords[name], onChange: (e) => setPasswords({ ...passwords, [name]: e.target.value }) })

  return (
    <section className="page">
      <h2 className="title">Mon compte</h2>
      <p className="lead">{user.email} <button type="button" className="link" onClick={onLogout}>Me déconnecter</button></p>
      <h3>Mes commandes</h3>
      <Orders />
      <div className="columns">
        <form onSubmit={saveAddress} noValidate>
          <h3>Mon adresse</h3>
          <AddressFields value={address} errors={result.form === 'address' ? result.data?.fields : undefined} onChange={setAddress} />
          {feedback('address', 'Adresse enregistrée.')}
          <button className="secondary">Enregistrer l'adresse</button>
        </form>
        <form onSubmit={changePassword} noValidate>
          <h3>Mon mot de passe</h3>
          <Field label="Mot de passe actuel" type="password" autoComplete="current-password" {...bind('current')} />
          <Field label="Nouveau mot de passe" type="password" autoComplete="new-password" hint="10 caractères au moins." {...bind('password')} />
          {feedback('password', 'Mot de passe changé. Vos autres appareils sont déconnectés.')}
          <button className="secondary">Changer le mot de passe</button>
        </form>
      </div>
    </section>
  )
}
