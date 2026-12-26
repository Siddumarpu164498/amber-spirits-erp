export interface ExportColumn<T = Record<string, unknown>> {
  key: string
  header: string
  /** Raw value written to Excel (numbers stay numeric). Defaults to `row[key]`. */
  value?: (row: T) => string | number | boolean | null | undefined
  /** Display text for PDF / print. Defaults to the raw value. */
  text?: (row: T) => string
  align?: 'left' | 'right'
}

export interface ExportMeta {
  title: string
  subtitle?: string
  filename: string
}

const rawValue = <T,>(column: ExportColumn<T>, row: T) =>
  column.value ? column.value(row) : ((row as Record<string, unknown>)[column.key] as string | number | null | undefined)

const textValue = <T,>(column: ExportColumn<T>, row: T) => {
  if (column.text) return column.text(row)
  const value = rawValue(column, row)
  return value === null || value === undefined ? '' : String(value)
}

const safeName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(0, 120)

export async function exportToExcel<T>(meta: ExportMeta, columns: ExportColumn<T>[], rows: T[]) {
  const XLSX = await import('xlsx')
  const sheet = XLSX.utils.aoa_to_sheet([
    columns.map((column) => column.header),
    ...rows.map((row) => columns.map((column) => rawValue(column, row) ?? '')),
  ])
  sheet['!cols'] = columns.map((column) => ({ wch: Math.min(40, Math.max(10, column.header.length + 2)) }))
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, meta.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))
  XLSX.writeFile(book, `${safeName(meta.filename)}.xlsx`)
}

export async function exportToPdf<T>(meta: ExportMeta, columns: ExportColumn<T>[], rows: T[]) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' })
  doc.setFontSize(15)
  doc.text(meta.title, 40, 42)
  doc.setFontSize(9)
  doc.setTextColor(110)
  doc.text([meta.subtitle, `Generated ${new Date().toLocaleString('en-IN')}`].filter(Boolean).join('  ·  '), 40, 58)
  autoTable(doc, {
    startY: 72,
    head: [columns.map((column) => column.header)],
    // jsPDF's built-in fonts cannot render the rupee sign.
    body: rows.map((row) => columns.map((column) => textValue(column, row).replace(/₹/g, 'Rs. '))),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [150, 34, 70] },
    columnStyles: Object.fromEntries(columns.map((column, index) => [index, { halign: column.align ?? 'left' }])),
  })
  doc.save(`${safeName(meta.filename)}.pdf`)
}

export function exportToCsv<T>(meta: ExportMeta, columns: ExportColumn<T>[], rows: T[]) {
  const escapeCell = (value: string) => {
    if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
    return value
  }
  const lines = [
    columns.map((column) => escapeCell(column.header)).join(','),
    ...rows.map((row) => columns.map((column) => escapeCell(textValue(column, row))).join(',')),
  ]
  const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${safeName(meta.filename)}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

/** Word-compatible export (HTML table saved as .doc — opens in Word and LibreOffice). */
export function exportToWord<T>(meta: ExportMeta, columns: ExportColumn<T>[], rows: T[]) {
  const head = columns.map((c) => `<th style="text-align:${c.align ?? 'left'}">${escapeHtml(c.header)}</th>`).join('')
  const body = rows
    .map((row) => `<tr>${columns.map((c) => `<td style="text-align:${c.align ?? 'left'}">${escapeHtml(textValue(c, row))}</td>`).join('')}</tr>`)
    .join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(meta.title)}</title></head><body>
    <h1>${escapeHtml(meta.title)}</h1>
    ${meta.subtitle ? `<p>${escapeHtml(meta.subtitle)}</p>` : ''}
  <table border="1" cellspacing="0" cellpadding="4"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`
  const blob = new Blob(['\uFEFF', html], { type: 'application/msword' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${safeName(meta.filename)}.doc`
  link.click()
  URL.revokeObjectURL(url)
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

/** Opens a print-friendly table in a new window (the browser's print dialog can also save as PDF). */
export function printTable<T>(meta: ExportMeta, columns: ExportColumn<T>[], rows: T[]) {
  const head = columns.map((c) => `<th style="text-align:${c.align ?? 'left'}">${escapeHtml(c.header)}</th>`).join('')
  const body = rows
    .map((row) => `<tr>${columns.map((c) => `<td style="text-align:${c.align ?? 'left'}">${escapeHtml(textValue(c, row))}</td>`).join('')}</tr>`)
    .join('')
  printHtml(meta.title, `
    <h1>${escapeHtml(meta.title)}</h1>
    ${meta.subtitle ? `<p class="muted">${escapeHtml(meta.subtitle)}</p>` : ''}
    <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`)
}

/** Prints trusted, already-escaped HTML in an isolated window. */
export function printHtml(title: string, html: string) {
  const win = window.open('', '_blank', 'width=900,height=700')
  if (!win) return
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
    <style>
      body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#18181b;margin:24px;font-size:12px}
      h1{font-size:18px;margin:0 0 4px} .muted{color:#71717a;margin:0 0 12px}
      table{width:100%;border-collapse:collapse;margin-top:8px} th,td{border-bottom:1px solid #e4e4e7;padding:6px 8px}
      th{background:#f4f4f5;font-size:11px;text-transform:uppercase;letter-spacing:.03em}
      @media print{body{margin:0}}
    </style></head><body>${html}<script>window.onload=()=>{window.print()}</script></body></html>`)
  win.document.close()
}

export { escapeHtml }
