/** The featured drop (latest live one, else the next one), the others, and the sold out ones. */
export function arrange(drops, now) {
  const time = (d) => new Date(d.opens_at).getTime()
  const live = drops.filter((d) => time(d) <= now && d.remaining > 0).sort((a, b) => time(b) - time(a))
  const upcoming = drops.filter((d) => time(d) > now).sort((a, b) => time(a) - time(b))
  const gone = drops.filter((d) => time(d) <= now && d.remaining === 0).sort((a, b) => time(b) - time(a))
  const [featured, ...others] = [...live, ...upcoming]
  return { featured, others, gone }
}
