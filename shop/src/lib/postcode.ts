// Local suggestions only. No customer address leaves checkout for lookup.
export function setupPostcode(form: HTMLFormElement) {
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement
  const code = field('postalCode')
  const select = form.querySelector<HTMLSelectElement>('#area')!
  const label = form.querySelector<HTMLElement>('#area-label')!
  let database: Promise<Record<string,string[][]>> | undefined
  code.addEventListener('input', async () => {
    label.hidden = true
    const current = code.value
    if (!/^\d{5}$/.test(current) || code.readOnly) return
    try {
      database ??= fetch('/thai-areas.json').then(r => r.json())
      const rows = (await database)[current]
      if (!rows || current !== code.value) return
      select.replaceChildren(new Option('เลือกตำบล หรือกรอกเอง', ''), ...rows.map((row,i) => new Option(row.join(' · '),String(i))))
      select.onchange = () => {
        if (select.value === '' || code.readOnly) return
        const row = rows[Number(select.value)]
        ;['subdistrict','district','province'].forEach((name,i) => {field(name).value = row[i]})
      }
      label.hidden = false
    } catch { database = undefined }
  })
}
