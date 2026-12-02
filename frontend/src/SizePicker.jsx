const SIZES = [38, 39, 40, 41, 42, 43, 44, 45, 46]

export default function SizePicker({ value, onChange }) {
  return (
    <fieldset className="sizes">
      <legend>Pointure</legend>
      <div className="options">
        {SIZES.map((s) => (
          <label key={s}><input type="radio" name="size" checked={value === s} onChange={() => onChange(s)} /><span>{s}</span></label>
        ))}
      </div>
    </fieldset>
  )
}
