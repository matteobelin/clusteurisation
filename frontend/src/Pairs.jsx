const MAX_MARKS = 100

/** One mark per pair (or per group of pairs for a large stock): the marks go out as the pairs are sold. */
export default function Pairs({ stock, remaining }) {
  const unit = Math.ceil(stock / MAX_MARKS)
  const total = Math.ceil(stock / unit)
  const left = Math.ceil(remaining / unit)
  return (
    <div className="pairs" role="img" aria-label={`${remaining} paires restantes sur ${stock}`}>
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < left ? 'left' : 'gone'} />)}
    </div>
  )
}
