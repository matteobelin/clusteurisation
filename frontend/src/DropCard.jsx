import { useState } from 'react'
import Pairs from './Pairs.jsx'
import SizePicker from './SizePicker.jsx'
import Sneaker from './Sneaker.jsx'
import { countdown, price } from './format.js'

export default function DropCard({ drop, now, onBuy, feedback = '', busy = false, featured = false }) {
  const [size, setSize] = useState(null)
  const [asked, setAsked] = useState(false)
  const wait = new Date(drop.opens_at).getTime() - now
  const open = wait <= 0
  const soldOut = open && drop.remaining === 0
  // The fewer pairs are left, the wider the number gets.
  const stretch = 60 + Math.round(90 * (1 - drop.remaining / drop.stock))

  function buy() {
    if (size) onBuy(drop, size)
    else setAsked(true)
  }
  function action() {
    if (!open) return <p className="countdown">Ouverture dans {countdown(wait)}</p>
    if (!featured && !soldOut) return <a className="button" href={`#/drop/${drop.id}`}>Choisir ma pointure</a>
    return <button onClick={buy} disabled={busy || soldOut}>{soldOut ? 'Épuisé' : 'Acheter'}</button>
  }

  return (
    <article className={featured ? 'featured' : 'row'} data-state={!open ? 'upcoming' : soldOut ? 'sold-out' : 'live'}>
      <Sneaker drop={drop} />
      <div className="identity">
        <h2>{drop.name}</h2>
        <p className="description">{drop.description}</p>
      </div>
      <div className="stock">
        <p className="count"><strong style={{ fontStretch: `${stretch}%` }}>{drop.remaining}</strong> <span>sur {drop.stock} paires</span></p>
        <Pairs stock={drop.stock} remaining={drop.remaining} />
      </div>
      <div className="purchase">
        {featured && open && !soldOut && <SizePicker value={size} onChange={setSize} />}
        <p className="price">{price(drop.price_cents)}</p>
        {action()}
        <p className="message" role="status">{asked && !size ? 'Choisissez votre pointure.' : feedback}</p>
      </div>
    </article>
  )
}
