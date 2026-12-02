import { useState } from 'react'
import Field from './Field.jsx'
import { api } from './api.js'
import { message } from './format.js'

export default function AuthPage({ onUser, waiting }) {
  const [creating, setCreating] = useState(true)
  const [form, setForm] = useState({ email: '', password: '' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const bind = (name) => ({ value: form[name], onChange: (e) => { setForm({ ...form, [name]: e.target.value }); setError(null) } })
  const bad = (name) => error?.fields?.[name]

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    const { ok, data } = await api('POST', creating ? 'account/register' : 'account/login', form)
    setBusy(false)
    if (ok) onUser(data)
    else setError(data)
  }

  return (
    <section className="page narrow">
      <h2 className="title">{creating ? 'Créer un compte' : 'Se connecter'}</h2>
      {waiting && <p className="lead">Un compte est nécessaire pour acheter. Votre pointure est gardée, pas encore la paire.</p>}
      <form onSubmit={submit} noValidate>
        <Field label="E-mail" type="email" autoComplete="email" error={bad('email') && 'Adresse e-mail invalide.'} {...bind('email')} />
        <Field label="Mot de passe" type="password" autoComplete={creating ? 'new-password' : 'current-password'}
          hint={creating ? '10 caractères au moins.' : undefined} error={bad('password') && '10 caractères au moins.'} {...bind('password')} />
        {error && <p className="alert" role="alert">{message(error.error)}</p>}
        <button disabled={busy}>{creating ? 'Créer mon compte' : 'Me connecter'}</button>
      </form>
      <button type="button" className="link" onClick={() => { setCreating(!creating); setError(null) }}>
        {creating ? "J'ai déjà un compte" : "Je n'ai pas de compte"}
      </button>
    </section>
  )
}
