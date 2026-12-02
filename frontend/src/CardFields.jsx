import Field from './Field.jsx'
import { ANSWERS, formatCvc, formatExpiry, formatNumber, testNumber } from './card.js'

const ERRORS = {
  number: { invalid: 'Numéro incorrect.', test_card_only: 'Carte de test uniquement. Ne saisissez jamais une vraie carte.' },
  expiry: { invalid: 'Format MM/AA.', expired: 'Cette carte est expirée.' },
  cvc: { invalid: 'Trois chiffres.' },
  holder: { invalid: 'Indiquez le nom.' },
}

export default function CardFields({ value, errors = {}, onChange }) {
  const field = (name, label, format, more) => (
    <Field label={label} value={value[name]} error={ERRORS[name][errors[name]]} autoComplete="off"
      onChange={(e) => onChange({ ...value, [name]: format(e.target.value) })} {...more} />
  )
  const fill = () => onChange({ ...value, number: testNumber(), expiry: '12/30', holder: value.holder || 'Carte de test' })

  return (
    <>
      <div className="test-mode">
        <p><strong>Boutique de test.</strong> Aucune vraie carte n'est acceptée.</p>
        <button type="button" className="link" onClick={fill}>Remplir la carte de test</button>
        <details>
          <summary>Le cryptogramme choisit la réponse de la banque</summary>
          <table>
            <thead><tr><th>CVC</th><th>Code</th><th>Réponse</th></tr></thead>
            <tbody>{ANSWERS.map(([cvc, code, text]) => <tr key={code}><td>{cvc}</td><td>{code}</td><td>{text}</td></tr>)}</tbody>
          </table>
        </details>
      </div>
      {field('number', 'Numéro de carte', formatNumber, { inputMode: 'numeric', placeholder: '9999 …' })}
      <div className="half">
        {field('expiry', 'Expiration', formatExpiry, { inputMode: 'numeric', placeholder: 'MM/AA' })}
        {field('cvc', 'Cryptogramme', formatCvc, { inputMode: 'numeric', placeholder: '3 chiffres' })}
      </div>
      {field('holder', 'Nom sur la carte', (v) => v, { maxLength: 80 })}
    </>
  )
}
