import Field from './Field.jsx'

const ERRORS = { name: 'Indiquez un nom.', street: 'Indiquez une adresse.', zip: 'Cinq chiffres.', city: 'Indiquez une ville.' }

export default function AddressFields({ value, errors = {}, onChange }) {
  const field = (name, label, more) => (
    <Field label={label} value={value[name]} error={errors[name] && ERRORS[name]} onChange={(e) => onChange({ ...value, [name]: e.target.value })} {...more} />
  )
  return (
    <>
      {field('name', 'Nom complet', { autoComplete: 'name', maxLength: 80 })}
      {field('street', 'Adresse', { autoComplete: 'street-address', maxLength: 120 })}
      <div className="pair">
        {field('zip', 'Code postal', { autoComplete: 'postal-code', inputMode: 'numeric', pattern: '[0-9]{5}', maxLength: 5 })}
        {field('city', 'Ville', { autoComplete: 'address-level2', maxLength: 80 })}
      </div>
    </>
  )
}

export const emptyAddress = (user) => user?.address ?? { name: '', street: '', zip: '', city: '' }
