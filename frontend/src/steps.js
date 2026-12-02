export const STEPS = [['adresse', 'Adresse'], ['livraison', 'Livraison'], ['paiement', 'Paiement']]

/** The step to show: the one asked for, unless an earlier one is not filled yet. */
export function currentStep(order, asked) {
  const reachable = !order.address ? 0 : !order.delivery ? 1 : 2
  const wanted = STEPS.findIndex(([key]) => key === asked)
  return wanted === -1 ? reachable : Math.min(wanted, reachable)
}
