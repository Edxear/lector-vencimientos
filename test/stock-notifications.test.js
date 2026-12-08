import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

async function setupNotifications(items, getDaysLeft) {
  const notified = []
  const shown = []
  const storage = new Map()
  globalThis.localStorage = {
    getItem: (key) => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  }
  globalThis.__notificationDaysLeft = getDaysLeft
  globalThis.__testNotifications = {
    db: { items: { toArray: async () => items }, products: { get: async () => ({ name: 'Producto' }) } },
    markNotified: async (id) => {
      notified.push(id)
      const item = items.find((entry) => entry.id === id)
      if (item) item.notifiedAt = Date.now()
    },
  }
  globalThis.window = { Notification: {} }
  globalThis.Notification = { permission: 'granted' }
  globalThis.document = { visibilityState: 'visible' }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { serviceWorker: { ready: Promise.resolve({ showNotification: async (...args) => shown.push(args) }) } },
  })
  const dbStub = `data:text/javascript,export const { db, markNotified } = globalThis.__testNotifications#${Math.random()}`
  const source = (await readFile(new URL('../src/lib/notifications.js', import.meta.url), 'utf8'))
    .replace("'./db'", JSON.stringify(dbStub))
    .replace("'./dates'", JSON.stringify('data:text/javascript,export const daysUntil = (date) => globalThis.__notificationDaysLeft(date)'))
    .replace("'./settings'", JSON.stringify('data:text/javascript,export const APP_CONTEXTS = {}; export const getAppUseCase = () => ""; export const getGeofenceForUseCase = () => ({})'))
    .replace("'./stock.js'", JSON.stringify(new URL('../src/lib/stock.js', import.meta.url).href))
    .replace("'./alarm.js'", JSON.stringify('data:text/javascript,export const playAlarm = async () => {}'))
  const module = await import(`data:text/javascript;base64,${Buffer.from(`${source}\n// ${Math.random()}`).toString('base64')}`)
  return { ...module, notified, shown, storage }
}

test('avisos locales ignoran lotes sin stock pero no lotes con stock', async () => {
  const items = [
    { id: 'zero', ean: '1', quantity: 0, expiryDate: '2030-01-01' },
    { id: 'full', ean: '2', quantity: 1, expiryDate: '2030-01-01' },
  ]
  const { checkExpiringNow, notified, shown } = await setupNotifications(items, () => 0)
  await checkExpiringNow()
  assert.deepEqual(notified, ['full'])
  assert.equal(shown.length, 1)
  assert.equal(shown[0][1].tag, 'item-full-d0')
})

test('avisa una vez por hito, recupera el más urgente y rearma al editar el lote', async () => {
  let left = 15
  const item = { id: 'full', ean: '2', quantity: 1, expiryDate: '2030-01-01', notifyDays: 15 }
  const { checkExpiringNow, setNotifyMilestones, notified, shown } = await setupNotifications([item], () => left)
  await Promise.all([checkExpiringNow(), checkExpiringNow()])
  await checkExpiringNow()
  assert.deepEqual(shown.map((entry) => entry[1].tag), ['item-full-d15'])
  left = 6
  await checkExpiringNow()
  left = 2
  await checkExpiringNow()
  left = 0
  await checkExpiringNow()
  await checkExpiringNow()
  assert.deepEqual(shown.map((entry) => entry[1].tag), [
    'item-full-d15', 'item-full-d7', 'item-full-d3', 'item-full-d0',
  ])
  assert.deepEqual(notified, ['full'])

  setNotifyMilestones([15])
  await checkExpiringNow()
  assert.equal(shown.length, 4)
  item.expiryDate = '2030-02-01'
  item.notifiedAt = null
  left = 10
  await checkExpiringNow()
  assert.equal(shown[4][1].tag, 'item-full-d15')
  assert.deepEqual(notified, ['full', 'full'])
})

test('respeta la anticipación y valida los hitos configurados', async () => {
  let left = 10
  const item = { id: 'a', ean: '1', quantity: 1, expiryDate: '2030-01-01', notifyDays: 3, notifiedAt: 123 }
  const { checkExpiringNow, getNotifyMilestones, setNotifyMilestones, shown, notified } = await setupNotifications([item], () => left)
  assert.deepEqual(getNotifyMilestones(), [15, 7, 3, 1, 0])
  setNotifyMilestones([7, 3, 0, 3])
  assert.deepEqual(getNotifyMilestones(), [7, 3, 0])
  assert.throws(() => setNotifyMilestones([]), /al menos un día/)
  assert.throws(() => setNotifyMilestones([4]), /válido/)
  await checkExpiringNow()
  left = 3
  await checkExpiringNow()
  assert.deepEqual(shown.map((entry) => entry[1].tag), ['item-a-d3'])
  assert.deepEqual(notified, [])
  item.notifyDays = 1
  item.notifiedAt = null
  left = 1
  await checkExpiringNow()
  assert.equal(shown.length, 1)
  left = 0
  await checkExpiringNow()
  assert.equal(shown[1][1].tag, 'item-a-d0')
})

test('la migración excluye stock cero del cron de avisos push', async () => {
  const sql = await readFile(new URL('../supabase/migration_v5.sql', import.meta.url), 'utf8')
  assert.match(sql, /create or replace function public\.cron_due/i)
  assert.match(sql, /i\.quantity\s*<>\s*0/i)
})
