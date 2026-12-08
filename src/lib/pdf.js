import { daysUntil } from './dates.js'
import { hasActiveStock } from './stock.js'

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function statusBadge(days, notifyDays = 15) {
  if (days < 0) return { text: `Vencido (hace ${-days} d)`, cls: 'red' }
  if (days === 0) return { text: 'Vence hoy', cls: 'red' }
  if (days <= 7) return { text: `${days} d`, cls: 'red' }
  if (days <= notifyDays) return { text: `${days} d`, cls: 'yellow' }
  return { text: `${days} d`, cls: 'green' }
}

export function buildInventoryPdfHtml(products, items, { generatedAt = new Date() } = {}) {
  const productMap = new Map(products.map((p) => [p.ean, p]))
  const activeItems = items
    .filter(hasActiveStock)
    .sort((a, b) => String(a.expiryDate || '').localeCompare(String(b.expiryDate || '')))

  let expiredCount = 0
  let soonCount = 0
  let totalUnits = 0

  const rowsHtml = activeItems.map((item) => {
    const prod = productMap.get(item.ean)
    const name = prod?.name || item.ean
    const detail = [prod?.brand, prod?.content].filter(Boolean).join(' · ')
    const days = daysUntil(item.expiryDate)
    const badge = statusBadge(days, item.notifyDays ?? 15)
    const qty = Number(item.quantity) || 1
    totalUnits += qty
    if (days < 0) expiredCount++
    else if (days <= (item.notifyDays ?? 15)) soonCount++

    return `
      <tr>
        <td>
          <strong>${escapeHtml(name)}</strong>
          ${detail ? `<div class="sub">${escapeHtml(detail)}</div>` : ''}
          <div class="sub">EAN: ${escapeHtml(item.ean)}</div>
        </td>
        <td>${escapeHtml(prod?.category || '—')}</td>
        <td>${escapeHtml(item.location || 'Sin área')}</td>
        <td class="num">${qty}</td>
        <td>${escapeHtml(item.expiryDate)}</td>
        <td><span class="badge ${badge.cls}">${escapeHtml(badge.text)}</span></td>
      </tr>
    `
  }).join('')

  const dateLabel = generatedAt.toLocaleString('es-AR')

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Reporte de Inventario y Vencimientos</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 24px; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 20px; color: #115e59; }
    .meta { font-size: 12px; color: #475569; text-align: right; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #f8fafc; }
    .kpi strong { display: block; font-size: 18px; color: #0f766e; }
    .kpi.warn strong { color: #b45309; }
    .kpi.danger strong { color: #b91c1c; }
    .kpi span { font-size: 11px; color: #475569; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { text-align: left; background: #f1f5f9; color: #1e293b; padding: 8px; border-bottom: 1px solid #cbd5e1; }
    td { padding: 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    td.num, th.num { text-align: right; }
    .sub { font-size: 11px; color: #475569; }
    .badge { display: inline-block; padding: 2px 7px; border-radius: 999px; font-weight: 600; font-size: 11px; }
    .badge.green { background: #dcfce7; color: #166534; }
    .badge.yellow { background: #fef3c7; color: #92400e; }
    .badge.red { background: #fee2e2; color: #991b1b; }
    .empty { padding: 24px; text-align: center; color: #475569; }
    @media print {
      body { margin: 12mm; }
      @page { size: A4; margin: 12mm; }
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Lector Vencimientos — Inventario Activo</h1>
      <div class="sub">Listado ordenado por fecha de vencimiento más próxima</div>
    </div>
    <div class="meta">Generado el ${escapeHtml(dateLabel)}</div>
  </header>

  <section class="kpis">
    <div class="kpi"><strong>${activeItems.length}</strong><span>Lotes activos</span></div>
    <div class="kpi"><strong>${totalUnits}</strong><span>Unidades totales</span></div>
    <div class="kpi warn"><strong>${soonCount}</strong><span>Por vencer pronto</span></div>
    <div class="kpi danger"><strong>${expiredCount}</strong><span>Vencidos</span></div>
  </section>

  ${activeItems.length === 0
    ? '<p class="empty">No hay lotes activos con stock en el inventario.</p>'
    : `<table>
        <thead>
          <tr>
            <th>Producto</th>
            <th>Categoría</th>
            <th>Área</th>
            <th class="num">Cant.</th>
            <th>Vencimiento</th>
            <th>Estado</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`}
</body>
</html>`
}

export function openInventoryPdfPrint(products, items) {
  const html = buildInventoryPdfHtml(products, items)
  // 'noopener' haría que window.open devuelva null; se corta el vínculo manualmente.
  const popup = window.open('', '_blank')
  if (!popup) {
    throw new Error('El navegador bloqueó la ventana emergente. Habilitá las ventanas emergentes para exportar el PDF.')
  }
  popup.opener = null
  popup.document.open()
  popup.document.write(html)
  popup.document.close()
  popup.focus()
  setTimeout(() => {
    popup.print()
  }, 250)
}
