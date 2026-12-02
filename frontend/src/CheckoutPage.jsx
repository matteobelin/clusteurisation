import { useCallback, useEffect, useState } from 'react'
import AddressFields, { emptyAddress } from './AddressFields.jsx'
import CardFields from './CardFields.jsx'
import Sneaker from './Sneaker.jsx'
import { api } from './api.js'
import { DELIVERY, message, price, timer } from './format.js'
import { cardErrors } from './card.js'
import { STEPS, currentStep } from './steps.js'

const SHIPPING = { standard: 0, express: 990 }
const EMPTY_CARD = { number: '', expiry: '', cvc: '', holder: '' }
const BUTTONS = ['Continuer vers la livraison', 'Continuer vers le paiement']

function Choice({ name, options, value, onChange }) {
  return (
    <div className="options" role="radiogroup" aria-label={name}>
      {options.map(([key, label, detail]) => (
        <label key={key}><input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} /><span>{label}{detail && <b>{detail}</b>}</span></label>
      ))}
    </div>
  )
}

export default function CheckoutPage({ id, stage, user, now, onUserChanged }) {
  const [order, setOrder] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [address, setAddress] = useState(() => emptyAddress(user))
  const [save, setSave] = useState(true)
  const [delivery, setDelivery] = useState('standard')
  const [card, setCard] = useState(EMPTY_CARD)

  const load = useCallback(async (first) => {
    const { ok, data } = await api('GET', `orders/${id}`)
    if (!ok) return setError(data)
    setOrder(data)
    if (first && data.address) setAddress(data.address)
    if (first && data.delivery) setDelivery(data.delivery)
  }, [id])
  useEffect(() => { load(true) }, [load])

  const status = order?.status
  useEffect(() => {
    if (status !== 'pending') return
    const t = setInterval(load, 600)
    return () => clearInterval(t)
  }, [status, load])
  useEffect(() => { if (status === 'paid') location.replace(`#/commande/${id}`) }, [status, id])
  useEffect(() => { setError(null) }, [stage])

  if (!order) return <p className="notice">{error ? 'Commande introuvable.' : 'On sort la boîte…'}</p>
  const left = new Date(order.expires_at).getTime() - now
  if (status === 'expired' || status === 'cancelled' || (status === 'reserved' && left <= 0)) {
    return (
      <section className="page narrow">
        <h2 className="title">Paire remise en vente</h2>
        {order.payment_error && status === 'cancelled' && <p className="alert" role="alert">{message(order.payment_error)} Code {order.payment_code}.</p>}
        <p className="lead">La réservation de {order.drop_name} est terminée. S'il en reste, vous pouvez retenter votre chance.</p>
        <a className="button" href={`#/drop/${order.drop_id}`}>Revoir {order.drop_name}</a>
      </section>
    )
  }

  const step = currentStep(order, stage)
  const waiting = status === 'pending'
  const link = (n) => `#/caisse/${id}/${STEPS[n][0]}`
  const shipping = step === 1 ? SHIPPING[delivery] : order.shipping_cents

  // The card goes to the payment provider only. The order is paid with the token it gives back.
  async function pay() {
    const fields = cardErrors(card, now)
    if (Object.keys(fields).length) return { ok: false, data: { error: 'card_invalid', fields } }
    const token = await api('POST', 'provider/tokens', card)
    if (!token.ok) return token
    const result = await api('POST', `orders/${id}/pay`, { token: token.data.token })
    setCard({ ...card, cvc: '' })
    return result
  }
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    const calls = [
      () => api('PUT', `orders/${id}/address`, { address, save }),
      () => api('PUT', `orders/${id}/delivery`, { delivery }),
      pay,
    ]
    const { ok, data } = await calls[step]()
    setError(ok ? null : data)
    if (ok && step === 0 && save) onUserChanged()
    await load()
    setBusy(false)
    if (ok && step < 2) location.hash = link(step + 1)
  }
  async function cancel() {
    await api('POST', `orders/${id}/cancel`)
    location.hash = '#/'
  }

  return (
    <section className="checkout">
      <form onSubmit={submit} noValidate>
        <nav className="crumbs" aria-label="Étapes de la commande">
          <ol>
            <li><a href={`#/drop/${order.drop_id}`}>Pointure</a></li>
            {STEPS.map(([key, label], n) => (
              <li key={key} aria-current={n === step ? 'step' : undefined}>{n < step && !waiting ? <a href={link(n)}>{label}</a> : label}</li>
            ))}
          </ol>
        </nav>

        <dl className="review">
          <div><dt>Compte</dt><dd>{user.email}</dd></div>
          {step > 0 && <div><dt>Adresse</dt><dd>{order.address.name}, {order.address.street}, {order.address.zip} {order.address.city}</dd>{!waiting && <a href={link(0)}>Modifier</a>}</div>}
          {step > 1 && <div><dt>Livraison</dt><dd>{DELIVERY[order.delivery]}, {price(order.shipping_cents)}</dd>{!waiting && <a href={link(1)}>Modifier</a>}</div>}
        </dl>

        <h2 className="title">{['Adresse', 'Livraison', 'Paiement'][step]}</h2>
        {order.payment_error && step === 2 && !waiting && <p className="alert" role="alert">{message(order.payment_error)} Code {order.payment_code}, carte …{order.card_last4}. La paire reste à vous le temps de réessayer.</p>}
        <fieldset className="step" disabled={busy || waiting}>
          {step === 0 && (
            <>
              <AddressFields value={address} errors={error?.fields} onChange={setAddress} />
              <label className="check"><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} /> Enregistrer cette adresse dans mon compte</label>
            </>
          )}
          {step === 1 && <Choice name="Mode de livraison" options={Object.entries(DELIVERY).map(([k, l]) => [k, l, price(SHIPPING[k])])} value={delivery} onChange={setDelivery} />}
          {step === 2 && <CardFields value={card} errors={error?.fields} onChange={(c) => { setCard(c); setError(null) }} />}
        </fieldset>
        {error && <p className="alert" role="alert">{message(error.error)}</p>}
        <div className="actions">
          <button disabled={busy || waiting}>{waiting ? 'Paiement en cours…' : BUTTONS[step] ?? `Payer ${price(order.price_cents + order.shipping_cents)}`}</button>
          {!waiting && (step > 0
            ? <a className="back" href={link(step - 1)}>Retour</a>
            : <button type="button" className="link" onClick={cancel}>Rendre la paire</button>)}
        </div>
      </form>

      <aside>
        <div className="summary">
          <Sneaker drop={{ id: order.drop_id, color: order.color }} />
          <h2>{order.drop_name}</h2>
          <p>Pointure {order.size}</p>
          <dl>
            <div><dt>La paire</dt><dd>{price(order.price_cents)}</dd></div>
            <div><dt>Livraison</dt><dd>{shipping === null ? 'À l’étape suivante' : price(shipping)}</dd></div>
            <div className="total"><dt>Total</dt><dd>{price(order.price_cents + (shipping ?? 0))}</dd></div>
          </dl>
          {!waiting && <p className="hold">Réservée encore <strong role="timer">{timer(left)}</strong></p>}
        </div>
      </aside>
    </section>
  )
}
