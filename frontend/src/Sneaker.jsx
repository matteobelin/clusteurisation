// Three original silhouettes, drawn for LastPair. The drop's colour dresses the upper.
const SHAPES = [
  { // runner
    upper: 'M70 190C64 150 74 112 96 92c14 16 40 24 66 14 14-6 22-16 30-28 22 12 38 34 62 54 34 28 82 34 132 42 34 6 52 18 54 42H74c-2-8-3-16-4-26Z',
    panel: 'M78 216c0-44 26-78 70-82 34-2 48 26 80 48 30 20 72 26 112 34H78Z',
    toe: 'M372 171c40 5 66 17 68 45h-92c-2-20 6-36 24-45Z',
    sole: 'M60 210C180 216 300 216 384 210c30-2 52-10 70-16 8-2 14 4 12 14-4 26-22 40-52 46-90 8-230 8-324 2-24-2-38-14-40-32-1-10 2-14 10-14Z',
    laces: ['M196 88l-22 24', 'M216 104l-24 24', 'M236 122l-24 24', 'M258 140l-22 22'],
  },
  { // low
    upper: 'M72 200c-4-36 2-70 18-88 26 12 62 10 92-14 26 24 46 40 80 48 46 10 104 10 146 24 22 8 32 22 32 46H74Z',
    panel: 'M74 216c-2-30 2-52 14-66 46 8 74 20 98 66H74Z',
    toe: 'M356 160c54 6 84 20 84 56H332c-2-26 6-46 24-56Z',
    sole: 'M60 210C180 216 300 216 384 210c30-2 52-10 70-16 8-2 14 4 12 14-4 26-22 40-52 46-90 8-230 8-324 2-24-2-38-14-40-32-1-10 2-14 10-14Z',
    laces: ['M190 104l-18 28', 'M210 120l-18 28', 'M232 134l-18 26', 'M256 144l-16 26'],
  },
  { // high
    upper: 'M74 200C66 140 78 84 82 34c36 10 74 8 106-6 4 38 20 70 48 92 40 32 100 34 150 48 36 10 54 22 54 48H76Z',
    panel: 'M80 120c36 10 70 8 104-10 14 40 40 64 70 106H78c-2-34-2-66 2-96Z',
    toe: 'M362 162c52 10 78 24 78 54H336c-2-26 8-44 26-54Z',
    sole: 'M60 210C180 216 300 216 384 210c30-2 52-10 70-16 8-2 14 4 12 14-4 26-22 40-52 46-90 8-230 8-324 2-24-2-38-14-40-32-1-10 2-14 10-14Z',
    laces: ['M188 44l-26 12', 'M194 68l-26 12', 'M204 92l-26 14', 'M220 114l-24 20', 'M242 132l-20 24'],
  },
]

export default function Sneaker({ drop }) {
  const s = SHAPES[drop.id % SHAPES.length]
  return (
    <svg className="sneaker" viewBox="40 10 430 260" style={{ '--shoe': drop.color }} aria-hidden="true">
      <path d={s.upper} className="upper" />
      <path d={s.panel} className="panel" />
      <path d={s.toe} className="toe" />
      <path d={s.sole} className="sole" />
      <path d="M92 234c110 8 230 8 330-6" className="tread" />
      {s.laces.map((d) => <path key={d} d={d} className="lace" />)}
    </svg>
  )
}
