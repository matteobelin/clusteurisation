export const price = (cents) => (cents === 0 ? 'Offert' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(cents / 100))

const pad = (n) => String(n).padStart(2, '0')

export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map(pad).join(':')
}

export function timer(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`
}

export const MESSAGES = {
  sold_out: 'Trop tard : tout est vendu ou réservé.',
  already_ordered: 'Vous avez déjà cette paire.',
  drop_not_open: "Le drop n'est pas encore ouvert.",
  reservation_lost: "La réservation n'est plus active.",
  email_taken: 'Un compte existe déjà avec cette adresse.',
  bad_credentials: 'E-mail ou mot de passe incorrect.',
  too_many_attempts: 'Trop d’essais. Réessayez dans cinq minutes.',
  invalid: 'Vérifiez les champs signalés.',
  card_invalid: 'Vérifiez les champs de la carte.',
  card_token_invalid: 'La carte doit être saisie à nouveau.',
  too_many_cards: 'Trop d’essais de carte. Réessayez dans cinq minutes.',
  do_not_honor: 'Paiement refusé par la banque.',
  insufficient_funds: 'Provision insuffisante.',
  expired_card: 'La banque indique une carte expirée.',
  limit_exceeded: 'Plafond de la carte dépassé.',
  issuer_unavailable: 'La banque est indisponible. Réessayez dans un instant.',
  timeout: 'La banque n’a pas répondu à temps. Vous n’avez pas été débité.',
  stolen_card: 'Carte déclarée volée. La commande est annulée.',
  incorrect_cvc: 'Cryptogramme incorrect.',
  unreachable: 'La boutique ne répond pas. Réessayez.',
}
export const message = (code) => MESSAGES[code] ?? 'Une erreur est survenue. Réessayez.'

export const STATUS = { reserved: 'Réservée', pending: 'Paiement en cours', paid: 'Payée', expired: 'Expirée', cancelled: 'Annulée' }
export const DELIVERY = { standard: 'Standard, 3 à 5 jours', express: 'Express, demain' }
