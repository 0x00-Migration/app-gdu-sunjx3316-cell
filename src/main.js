import { locale, setLocale, t, translate } from './i18n.js'

const el = id => document.getElementById(id)
const state = {
  mode: 'pick', roots: [], root: '', path: '', folders: [], scan: null,
  phase: 'roots', error: null, target: null, deleting: false,
}
let currentRequest

function node(tag, cls, text) {
  const result = document.createElement(tag)
  if (cls) result.className = cls
  if (text !== undefined) result.textContent = text
  return result
}

function nameNode(name) {
  const label = node('bdi', '', name)
  label.title = name
  return label
}

function icon(kind) {
  const result = node('span', 'icon ' + kind + '-icon')
  result.setAttribute('aria-hidden', 'true')
  return result
}

function rootLabel(root = state.roots.find(item => item.id === state.root)) {
  if (!root) return ''
  const key = { demo: 'demoRoot', documents: 'documentsRoot', downloads: 'downloadsRoot' }[root.id]
  return key ? t(key) : root.label
}

function formatSize(input) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
  let value = input
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: unit && value < 10 ? 2 : 1 }).format(value) + ' ' + units[unit]
}

function shareOf(value, total) {
  if (!total || !value) return '0%'
  const share = value / total
  if (share < .001) return '<0.1%'
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(share)
}

function message(key) { el('live').textContent = key }

async function api(route, params, options = {}) {
  const query = new URLSearchParams(params).toString()
  const response = await fetch('/api/' + route + (query ? '?' + query : ''), { cache: 'no-store', ...options })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : t('statusError', { status: response.status }))
  if (!body) throw new Error(t('unavailable'))
  return body
}

function begin(phase) {
  currentRequest?.abort()
  currentRequest = new AbortController()
  state.phase = phase
  state.error = null
  render()
  return currentRequest.signal
}

function fail(signal, error, key, retry) {
  if (signal.aborted) return
  state.phase = 'error'
  state.error = { key, detail: error.message, retry }
  render()
}

async function loadRoots() {
  state.mode = 'pick'
  const signal = begin('roots')
  try {
    const { roots } = await api('roots', {}, { signal })
    if (signal.aborted) return
    if (!Array.isArray(roots)) throw new Error(t('unavailable'))
    state.roots = roots
    if (roots.length) return browse(roots[0].id, '')
    state.phase = 'ready'
    render()
  } catch (error) { fail(signal, error, 'rootError', loadRoots) }
}

async function browse(root, path) {
  const opening = state.phase !== 'roots'
  state.mode = 'pick'
  state.root = root
  state.path = path
  state.folders = []
  const signal = begin('folders')
  if (opening) el('browse-path').focus()
  try {
    const { directories } = await api('directories', { root, path }, { signal })
    if (signal.aborted) return
    if (!Array.isArray(directories)) throw new Error(t('unavailable'))
    state.folders = directories
    state.phase = 'ready'
    render()
    message(t('foldersCount', { n: directories.length }))
  } catch (error) { fail(signal, error, 'foldersError', () => browse(root, path)) }
}

async function scan(root, path, successNote = '') {
  state.mode = 'results'
  state.root = root
  state.path = path
  state.scan = null
  const signal = begin('scan')
  el('scan-path').focus()
  message(t('scanning'))
  try {
    const data = await api('scan', { root, path }, { signal })
    if (signal.aborted) return
    if (!Array.isArray(data.entries) || !Number.isFinite(data.total) || data.total < 0) throw new Error(t('unavailable'))
    state.scan = data
    state.phase = 'ready'
    render()
    message([successNote, t('scanned', { size: formatSize(data.total) })].filter(Boolean).join(' '))
  } catch (error) { fail(signal, error, 'scanError', () => scan(root, path)) }
}

function crumbs(container, open) {
  const items = []
  const pieces = state.path.split('/').filter(Boolean)
  const segments = [rootLabel(), ...pieces]
  for (let i = 0; i < segments.length; i++) {
    if (i) {
      const sep = node('span', 'sep', '/')
      sep.setAttribute('aria-hidden', 'true')
      items.push(sep)
    }
    const name = nameNode(segments[i])
    if (i === segments.length - 1) {
      name.setAttribute('aria-current', 'location')
      items.push(name)
    } else {
      const button = node('button')
      button.type = 'button'
      button.append(name)
      const path = pieces.slice(0, i).join('/')
      button.onclick = () => open(state.root, path)
      items.push(button)
    }
  }
  container.replaceChildren(...items)
}

function renderPicker() {
  const options = state.roots.map(root => {
    const option = node('option', '', rootLabel(root))
    option.value = root.id
    return option
  })
  const select = el('root')
  const placeholder = node('option', '', t('selectRoot'))
  placeholder.value = ''
  select.replaceChildren(...(options.length ? options : [placeholder]))
  select.value = state.root
  select.disabled = !options.length
  el('scan').disabled = !state.root || state.phase === 'roots'
  crumbs(el('browse-path'), browse)
  const list = el('directories')
  list.setAttribute('aria-busy', String(['folders', 'roots'].includes(state.phase)))
  el('directory-count').textContent = state.phase === 'ready' && options.length ? String(state.folders.length) : ''
  const info = state.phase === 'roots' ? 'loadingRoots'
    : state.phase === 'folders' ? 'loadingFolders'
    : state.phase === 'error' ? ''
    : !options.length ? 'noRoots'
    : !state.folders.length ? 'noFolders' : ''
  if (info) return list.replaceChildren(node('p', 'panel-note', t(info)))
  const fragment = document.createDocumentFragment()
  const folders = [...state.folders].sort((a, b) => a.name.localeCompare(b.name, locale, { numeric: true }))
  for (const folder of folders) {
    const button = node('button', 'directory-row')
    button.type = 'button'
    button.dataset.path = folder.path
    button.setAttribute('aria-label', t('openNamed', { name: folder.name }))
    const arrow = node('span', 'chevron', '›')
    arrow.setAttribute('aria-hidden', 'true')
    button.append(icon('folder'), nameNode(folder.name), arrow)
    button.onclick = () => browse(state.root, folder.path)
    fragment.append(button)
  }
  list.replaceChildren(fragment)
}

function drawChart(entries, total) {
  const chart = el('chart')
  const legend = el('legend')
  chart.replaceChildren()
  legend.replaceChildren()
  if (!total) {
    legend.append(node('li', 'muted', t('zeroUsage')))
    return
  }
  const slices = entries.slice(0, 5).filter(entry => entry.size > 0)
    .map((entry, index) => ({ name: entry.name, size: entry.size, color: index + 1 }))
  const remaining = total - slices.reduce((sum, slice) => sum + slice.size, 0)
  if (remaining > 0) slices.push({ name: t('other'), size: remaining, color: 6 })
  for (const slice of slices) {
    const percent = shareOf(slice.size, total)
    const block = node('i')
    const dot = node('i', 'swatch')
    block.style.width = (slice.size / total * 100) + '%'
    block.title = slice.name + ' · ' + percent
    block.style.backgroundColor = dot.style.backgroundColor = 'var(--c' + slice.color + ')'
    chart.append(block)
    const item = node('li')
    item.append(dot, nameNode(slice.name), node('span', '', percent))
    legend.append(item)
  }
}

function entryRow(entry, total) {
  const isDirectory = entry.type === 'directory'
  const row = node('tr')
  row.dataset.path = entry.path
  const nameCell = node('td')
  const label = node(isDirectory ? 'button' : 'span', isDirectory ? 'file-link' : 'file-name')
  label.append(icon(isDirectory ? 'folder' : 'file'), nameNode(entry.name))
  if (isDirectory) {
    label.type = 'button'
    label.setAttribute('aria-label', t('openNamed', { name: entry.name }))
    label.onclick = () => scan(state.root, entry.path)
  } else {
    label.prepend(node('span', 'sr-only', t('file') + ' '))
  }
  nameCell.append(label)
  const action = node('td', 'delete-cell')
  if (entry.type === 'file') {
    const button = node('button', 'delete-file')
    button.type = 'button'
    button.title = t('deleteNamed', { name: entry.name })
    button.setAttribute('aria-label', button.title)
    button.append(icon('bin'))
    button.onclick = () => openConfirm(entry)
    action.append(button)
  }
  const size = node('td', '', formatSize(entry.size))
  size.title = new Intl.NumberFormat(locale).format(entry.size) + ' B'
  row.append(nameCell, size, node('td', '', shareOf(entry.size, total)), action)
  return row
}

function renderResults() {
  crumbs(el('scan-path'), scan)
  el('rescan').disabled = state.phase === 'scan'
  el('results').setAttribute('aria-busy', String(state.phase === 'scan'))
  el('scan-state').hidden = !!state.scan
  el('scan-state').textContent = t(state.phase === 'scan' ? 'scanning' : 'scanFailed')
  el('data').hidden = !state.scan
  if (!state.scan) return
  el('partial').hidden = !state.scan.partial
  const { total, entries } = state.scan
  const ordered = [...entries].sort((a, b) => b.size - a.size || a.name.localeCompare(b.name, locale, { numeric: true }))
  const folders = entries.filter(entry => entry.type === 'directory').length
  const files = entries.length - folders
  el('total').textContent = formatSize(total)
  el('item-count').textContent = locale === 'en'
    ? folders + (folders === 1 ? ' folder · ' : ' folders · ') + files + (files === 1 ? ' file' : ' files')
    : t('resultCount', { folders, files })
  drawChart(ordered, total)
  const rows = document.createDocumentFragment()
  for (const entry of ordered) rows.append(entryRow(entry, total))
  el('entries').replaceChildren(rows)
  el('empty-scan').hidden = entries.length !== 0
}

function render() {
  const picking = state.mode === 'pick'
  el('intro').textContent = t(picking ? 'pickerIntro' : 'resultsIntro')
  el('result-actions').hidden = picking
  el('picker').hidden = !picking
  el('results').hidden = picking
  el('notice').hidden = !state.error
  if (state.error) el('notice-text').textContent = [t(state.error.key), state.error.detail].filter(Boolean).join(' ')
  if (picking) renderPicker()
  else renderResults()
}

function openConfirm(entry) {
  if (entry.type !== 'file') return
  state.target = { root: state.root, directory: state.path, entry }
  el('delete-target').textContent = [rootLabel(), entry.path].filter(Boolean).join(' / ')
  el('delete-error').hidden = true
  el('confirm').showModal()
  el('cancel-delete').focus()
}

async function removeFile() {
  if (!state.target || state.deleting) return
  const { root, directory, entry } = state.target
  state.deleting = true
  el('delete-error').hidden = true
  el('confirm-delete').disabled = el('cancel-delete').disabled = true
  el('confirm-delete').textContent = t('deleting')
  try {
    const result = await api('file', { root, path: entry.path }, { method: 'DELETE' })
    if (result.ok !== true) throw new Error(t('unavailable'))
    el('confirm').close()
    el('choose').focus()
    await scan(root, directory, t('deleted', { name: entry.name }))
  } catch (error) {
    el('delete-error').textContent = t('deleteError') + ' ' + error.message
    el('delete-error').hidden = false
  } finally {
    state.deleting = false
    el('confirm-delete').disabled = el('cancel-delete').disabled = false
    el('confirm-delete').textContent = t('delete')
  }
}

function updateLanguage() {
  translate()
  el('language').value = locale
  document.title = 'gdu · ' + t('title')
  el('browse-path').setAttribute('aria-label', t('browsePath'))
  el('scan-path').setAttribute('aria-label', t('scanPath'))
  el('results').setAttribute('aria-label', t('scanResults'))
}

el('language').onchange = event => { setLocale(event.target.value); updateLanguage(); render() }
el('root').onchange = event => browse(event.target.value, '')
el('scan').onclick = el('rescan').onclick = () => scan(state.root, state.path)
el('choose').onclick = () => browse(state.root, state.path)
el('retry').onclick = () => state.error?.retry()
el('cancel-delete').onclick = () => el('confirm').close()
el('confirm').addEventListener('cancel', event => { if (state.deleting) event.preventDefault() })
el('confirm').addEventListener('close', () => { state.target = null })
el('confirm-delete').onclick = removeFile

updateLanguage()
loadRoots()
