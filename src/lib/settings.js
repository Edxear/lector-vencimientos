import { supabase } from './supabase'

const KEY = 'lv-default-notify-days'
const USE_KEY = 'lv-app-use-case'
const ORDER_KEY = 'lv-date-order'
const GEOFENCE_KEY = 'lv-geofence'
const CUSTOM_CATEGORIES_KEY = 'lv-custom-categories'

export const NOTIFY_OPTIONS = [3, 7, 15, 30]
export const LOCATIONS = ['Almacén', 'Frío', 'Congelados', 'Bazar', 'Verdulería', 'Carnicería', 'Devolución Proveedor']
export const CATEGORIES = ['Lácteos', 'Carnes', 'Frutas y verduras', 'Almacén', 'Bebidas', 'Congelados', 'Limpieza', 'Otros']
export const APP_CONTEXTS = {
  comercio: {
    label: 'Comercio',
    zones: LOCATIONS,
    geofenceLabel: 'el local',
    radius: 400,
  },
}

function readGeofenceMap() {
  try {
    const raw = localStorage.getItem(GEOFENCE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function writeGeofenceMap(map) {
  localStorage.setItem(GEOFENCE_KEY, JSON.stringify(map))
}

export function getDefaultNotifyDays() {
  const v = Number(localStorage.getItem(KEY))
  return NOTIFY_OPTIONS.includes(v) ? v : 15
}

export function setDefaultNotifyDays(days) {
  localStorage.setItem(KEY, String(days))
}

export function clearLocalSettings() {
  for (const key of [KEY, USE_KEY, ORDER_KEY, GEOFENCE_KEY, CUSTOM_CATEGORIES_KEY]) localStorage.removeItem(key)
}

export function getAppUseCase() {
  return 'comercio'
}

export function getGeofenceForUseCase(useCase = getAppUseCase()) {
  const safe = APP_CONTEXTS[useCase] ? useCase : 'comercio'
  const parsed = readGeofenceMap()
  const fallback = {
    latitude: 0,
    longitude: 0,
    radius: APP_CONTEXTS[safe].radius,
    label: APP_CONTEXTS[safe].geofenceLabel,
    saved: false,
  }
  if (!parsed || !parsed[safe]) return fallback
  return { ...fallback, ...parsed[safe], saved: true }
}

export function setGeofenceForUseCase(useCase, geofence) {
  const safe = APP_CONTEXTS[useCase] ? useCase : 'comercio'
  const map = readGeofenceMap()
  map[safe] = {
    latitude: Number(geofence.latitude),
    longitude: Number(geofence.longitude),
    radius: Number(geofence.radius) || APP_CONTEXTS[safe].radius,
    label: geofence.label || APP_CONTEXTS[safe].geofenceLabel,
    saved: true,
  }
  writeGeofenceMap(map)
}

export function clearGeofenceForUseCase(useCase = getAppUseCase()) {
  const map = readGeofenceMap()
  delete map[useCase]
  writeGeofenceMap(map)
}

export const DATE_ORDER_OPTIONS = [
  { value: 'AUTO', label: 'Automático (detectar según el envase o ticket)' },
  { value: 'DMY', label: 'Día/Mes/Año (31/12/26)' },
  { value: 'MDY', label: 'Mes/Día/Año (12/31/26)' },
  { value: 'YMD', label: 'Año/Mes/Día (26/12/31)' },
]

export function getDateOrder() {
  const v = localStorage.getItem(ORDER_KEY)
  return DATE_ORDER_OPTIONS.some((o) => o.value === v) ? v : 'AUTO'
}

export function setDateOrder(order) {
  localStorage.setItem(ORDER_KEY, order)
}

export async function syncUserSettingsToSupabase() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  if (!sessionData?.session) throw new Error('No hay una sesión disponible para sincronizar las preferencias.')

  const geofence = getGeofenceForUseCase()
  const payload = {
    user_id: sessionData.session.user.id,
    app_use_case: getAppUseCase(),
    date_order: getDateOrder(),
    default_notify_days: getDefaultNotifyDays(),
    geofence_latitude: geofence.saved ? geofence.latitude : null,
    geofence_longitude: geofence.saved ? geofence.longitude : null,
    geofence_radius: geofence.radius,
  }

  const { error } = await supabase.from('user_settings').upsert(payload, { onConflict: 'user_id' })
  if (error) throw error
}

export async function hydrateUserSettingsFromSupabase() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  if (!sessionData?.session) throw new Error('No hay una sesión disponible para cargar las preferencias.')

  const { data, error } = await supabase.from('user_settings').select('*').maybeSingle()
  if (error && error.code !== 'PGRST116') {
    throw error
  }
  if (!data) return

  if (NOTIFY_OPTIONS.includes(Number(data.default_notify_days))) {
    setDefaultNotifyDays(Number(data.default_notify_days))
  }
  if (DATE_ORDER_OPTIONS.some((o) => o.value === data.date_order)) {
    setDateOrder(data.date_order)
  }
  if (data.app_use_case === 'comercio' && data.geofence_latitude != null && data.geofence_longitude != null &&
      Number.isFinite(Number(data.geofence_latitude)) && Number.isFinite(Number(data.geofence_longitude))) {
    setGeofenceForUseCase('comercio', {
      latitude: Number(data.geofence_latitude),
      longitude: Number(data.geofence_longitude),
      radius: Number(data.geofence_radius) || APP_CONTEXTS.comercio.radius,
      label: APP_CONTEXTS.comercio.geofenceLabel,
    })
  }
}

export function getCustomCategories() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_CATEGORIES_KEY) || '[]')
    return Array.isArray(raw) ? raw.map((c) => String(c).trim()).filter(Boolean) : []
  } catch {
    return []
  }
}

export function getAllCategories() {
  const seen = new Set(CATEGORIES.map((c) => c.toLowerCase()))
  const custom = []
  for (const cat of getCustomCategories()) {
    const key = cat.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      custom.push(cat)
    }
  }
  return [...CATEGORIES, ...custom]
}

export function addCustomCategory(name) {
  const clean = String(name || '').trim()
  if (!clean) throw new Error('Ingresá un nombre para la categoría.')
  if (clean.length > 40) throw new Error('El nombre de la categoría es demasiado largo (máx. 40 caracteres).')
  const all = getAllCategories()
  if (all.some((c) => c.toLowerCase() === clean.toLowerCase())) {
    throw new Error('Esa categoría ya existe.')
  }
  const next = [...getCustomCategories(), clean]
  localStorage.setItem(CUSTOM_CATEGORIES_KEY, JSON.stringify(next))
  return getAllCategories()
}

export function removeCustomCategory(name) {
  const target = String(name || '').trim().toLowerCase()
  const next = getCustomCategories().filter((c) => c.toLowerCase() !== target)
  localStorage.setItem(CUSTOM_CATEGORIES_KEY, JSON.stringify(next))
  return getAllCategories()
}
