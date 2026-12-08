import { db, markNotified } from './db'
import { daysUntil } from './dates'
import { APP_CONTEXTS, getAppUseCase, getGeofenceForUseCase } from './settings'
import { hasActiveStock } from './stock.js'
import { playAlarm } from './alarm.js'

const MILESTONES_KEY = 'lv-notify-milestones'
const NOTIFIED_MILESTONES_KEY = 'lv-notified-milestones'
const DEFAULT_NOTIFY_MILESTONES = [15, 7, 3, 1, 0]

export const ALL_NOTIFY_MILESTONES = [
  { days: 30, label: '30 días antes' },
  { days: 15, label: '15 días antes' },
  { days: 7, label: '7 días antes' },
  { days: 3, label: '3 días antes' },
  { days: 1, label: '1 día antes (mañana)' },
  { days: 0, label: 'El mismo día (hoy)' },
]

function normalizeMilestones(daysList) {
  const allowed = new Set(ALL_NOTIFY_MILESTONES.map((entry) => entry.days))
  return [...new Set(daysList.filter((day) => Number.isInteger(day) && allowed.has(day)))].sort((a, b) => b - a)
}

export function getNotifyMilestones() {
  const raw = localStorage.getItem(MILESTONES_KEY)
  if (raw === null) return [...DEFAULT_NOTIFY_MILESTONES]
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('La configuración de recordatorios escalonados es inválida.')
  const clean = normalizeMilestones(parsed)
  if (!clean.length || clean.length !== new Set(parsed).size) {
    throw new Error('La configuración de recordatorios escalonados es inválida.')
  }
  return clean
}

export function setNotifyMilestones(daysList) {
  if (!Array.isArray(daysList)) throw new Error('Los días de aviso deben ser una lista.')
  const clean = normalizeMilestones(daysList)
  if (!clean.length || clean.length !== new Set(daysList).size) {
    throw new Error('Seleccioná al menos un día de aviso válido.')
  }
  localStorage.setItem(MILESTONES_KEY, JSON.stringify(clean))
}

function readSentMilestones() {
  const raw = localStorage.getItem(NOTIFIED_MILESTONES_KEY)
  if (raw === null) return {}
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('El historial de recordatorios escalonados es inválido.')
  }
  return parsed
}

function writeSentMilestones(map) {
  localStorage.setItem(NOTIFIED_MILESTONES_KEY, JSON.stringify(map))
}

export function clearSentMilestonesForItem(itemId) {
  const map = readSentMilestones()
  delete map[itemId]
  writeSentMilestones(map)
}

export function clearNotifyMilestones() {
  localStorage.removeItem(MILESTONES_KEY)
  localStorage.removeItem(NOTIFIED_MILESTONES_KEY)
}

function haversineKm(a, b) {
  const earthR = 6371
  const toRad = (v) => (v * Math.PI) / 180
  const dLat = toRad(b.latitude - a.latitude)
  const dLon = toRad(b.longitude - a.longitude)
  const lat1 = toRad(a.latitude)
  const lat2 = toRad(b.latitude)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * earthR * Math.asin(Math.sqrt(h))
}

async function getLocationContext() {
  if (!('geolocation' in navigator)) return { allowed: false }
  const useCase = getAppUseCase()
  const ctx = APP_CONTEXTS[useCase]
  const geofence = getGeofenceForUseCase(useCase)
  try {
    const permission = await navigator.permissions?.query?.({ name: 'geolocation' }).catch(() => null)
    if (permission && permission.state === 'denied') return { allowed: false, useCase: ctx.label }
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 5000, maximumAge: 300000 })
    })
    const current = { latitude: pos.coords.latitude, longitude: pos.coords.longitude }
    const geofenceActive = geofence.saved && Number.isFinite(geofence.latitude) && Number.isFinite(geofence.longitude)
      ? haversineKm(current, geofence) <= (Number(geofence.radius) || ctx.radius) / 1000
      : false
    return {
      allowed: true,
      useCase: ctx.label,
      geofenceLabel: geofence.label || ctx.geofenceLabel,
      radius: Number(geofence.radius) || ctx.radius,
      geofenceActive,
      coords: current,
    }
  } catch {
    return { allowed: false, useCase: ctx.label }
  }
}

function buildBody(name, left, itemLocation, proximity) {
  const locationText = itemLocation ? ` en ${itemLocation}` : ''
  const phrase = left < 0 ? `venció hace ${-left} día(s)` : left === 0 ? 'vence hoy' : `vence en ${left} día(s)`
  if (proximity?.allowed && proximity.useCase) {
    const context = proximity.geofenceActive ? `Ubicación activa ${proximity.geofenceLabel}.` : `Ubicación detectada para ${proximity.useCase.toLowerCase()}.`
    return `${context} ${name}${locationText} ${phrase}.`
  }
  return `${name}${locationText} ${phrase}.`
}

let pendingCheck

export function checkExpiringNow() {
  if (pendingCheck) return pendingCheck
  const check = () => checkExpiringMilestones()
  pendingCheck = (navigator.locks
    ? navigator.locks.request('lv-expiry-notifications', check)
    : check()).finally(() => { pendingCheck = null })
  return pendingCheck
}

async function checkExpiringMilestones() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  const reg = await navigator.serviceWorker?.ready
  if (!reg) return
  const items = await db.items.toArray()
  const locationContext = await getLocationContext()
  const milestones = getNotifyMilestones()
  const sentMap = readSentMilestones()
  let shown = false
  for (const it of items) {
    if (!hasActiveStock(it)) continue
    const left = daysUntil(it.expiryDate)
    const maxLead = it.notifyDays ?? 15
    const previous = sentMap[it.id]
    const alreadySent = previous?.expiryDate === it.expiryDate && previous?.notifyDays === maxLead && Array.isArray(previous.sent)
      ? previous.sent
      : []
    const due = milestones.filter((day) => day <= maxLead && left <= day)
    if (!due.length) continue
    const milestone = Math.min(...due)
    if (!alreadySent.some((day) => day <= milestone)) {
      const p = await db.products.get(it.ean)
      const body = buildBody(p?.name || it.ean, left, it.location, locationContext)
      await reg.showNotification(locationContext.allowed ? `Aviso contextual · ${locationContext.useCase}` : 'Próximo a vencer', {
        body,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: `item-${it.id}-d${milestone}`,
      })
      sentMap[it.id] = { expiryDate: it.expiryDate, notifyDays: maxLead, sent: [...new Set([...alreadySent, ...due])] }
      writeSentMilestones(sentMap)
      shown = true
    }
    if (!it.notifiedAt) await markNotified(it.id)
  }
  if (shown && document.visibilityState === 'visible') await playAlarm()
}

// Agrega esta función al final de src/lib/notifications.js
export async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    console.warn('Este navegador no soporta notificaciones.')
    return false
  }
  
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false

  try {
    const permission = await Notification.requestPermission()
    return permission === 'granted'
  } catch (error) {
    console.error('Error al solicitar permisos de notificación:', error)
    return false
  }
}

// Genera un .ics con alarma antes del vencimiento
export function buildIcs(name, expiryISO, notifyDays = 15) {
  const d = expiryISO.replace(/-/g, '')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Lector Vencimientos//ES',
    'BEGIN:VEVENT',
    `UID:${Date.now()}@lector-vencimientos`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`,
    `DTSTART;VALUE=DATE:${d}`,
    `SUMMARY:Vence: ${name}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${name} vence en ${notifyDays} días`,
    `TRIGGER:-P${notifyDays}D`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}
