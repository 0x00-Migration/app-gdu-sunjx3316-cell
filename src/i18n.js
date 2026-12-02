import en from './locales/en.js'
import zh from './locales/zh.js'

const catalogs = { zh, en }
const preference = 'gdu.language'

function preferredLocale() {
  try {
    const saved = localStorage.getItem(preference)
    if (Object.hasOwn(catalogs, saved)) return saved
  } catch {}
  return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh'
}

export let locale = preferredLocale()

export function setLocale(value) {
  if (!Object.hasOwn(catalogs, value)) return
  locale = value
  try { localStorage.setItem(preference, value) } catch {}
}

export function t(key, values = {}) {
  const text = catalogs[locale][key] ?? zh[key] ?? key
  return text.replace(/\{(\w+)\}/g, (all, name) => name in values ? String(values[name]) : all)
}

export function translate(root = document) {
  document.documentElement.lang = locale
  for (const element of root.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n)
}
