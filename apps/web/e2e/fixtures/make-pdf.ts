/**
 * A tiny valid PDF, one page per entry: a gray page with a black bar of that width (so the
 * thumbnails differ). Low entropy, generated on the fly: no real plan data and no binary fixture.
 */
export function makePdf(barWidths: number[]): Buffer {
  const objects: string[] = []
  const pageIds = barWidths.map((_, i) => 4 + i * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${barWidths.length} >>`
  barWidths.forEach((width, i) => {
    const stream = `0.9 g 0 0 400 300 re f 0 g 20 130 ${width} 40 re f`
    objects[pageIds[i]!] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents ${pageIds[i]! + 1} 0 R >>`
    objects[pageIds[i]! + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, id) => {
    offsets[id] = out.length
    out += `${id} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objects.length; id++) {
    out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
