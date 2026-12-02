import { useEffect, useState } from 'react'
import Sneaker from './Sneaker.jsx'
import { api } from './api.js'
import { DELIVERY, STATUS, price } from './format.js'

export default function OrderPage({ id }) {
  const [order, setOrder] = useState(undefined)
  useEffect(() => { api('GET', `orders/${id}`).then(({ ok, data }) => setOrder(ok ? data : null)) }, [id])
  if (order === undefined) return <p className="notice">Chargement…</p>
  if (order === null) return <p className="notice">Commande introuvable.</p>
  return (
    <section className="receipt">
      <div>
        <h2 className="title">{order.status === 'paid' ? 'La paire est à vous.' : STATUS[order.status]}</h2>
        <p className="lead">Commande n° {order.number}, {order.drop_name}{order.size ? `, pointure ${order.size}` : ''}.</p>
        {order.address && (
          <dl>
            <div><dt>Livrée à</dt><dd>{order.address.name}<br />{order.address.street}<br />{order.address.zip} {order.address.city}</dd></div>
            <div><dt>Envoi</dt><dd>{DELIVERY[order.delivery]}</dd></div>
            {order.card_last4 && <div><dt>Payée par</dt><dd>Carte …{order.card_last4}</dd></div>}
            <div className="total"><dt>Total</dt><dd>{price(order.price_cents + order.shipping_cents)}</dd></div>
          </dl>
        )}
        <a className="button" href="#/commandes">Mes commandes</a>
      </div>
      <Sneaker drop={{ id: order.drop_id, color: order.color }} />
    </section>
  )
}
