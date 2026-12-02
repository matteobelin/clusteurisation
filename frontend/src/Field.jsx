import { useId } from 'react'

export default function Field({ label, error, hint, ...input }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? `${id}-d` : undefined} required {...input} />
      {(error || hint) && <p id={`${id}-d`} className={error ? 'error' : 'hint'}>{error || hint}</p>}
    </div>
  )
}
