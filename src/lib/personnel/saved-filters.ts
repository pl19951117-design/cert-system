import { EMPTY_FILTERS } from './filter'
import type { FilterState } from './types'

export type SavedFilter = { name: string; filters: FilterState }

export function filtersKey(userId: number, account: string) {
  return `personnel-filters:${userId}:${encodeURIComponent(account)}`
}

export function parseSavedFilters(raw: string | null): SavedFilter[] {
  if (!raw) return []
  try {
    const list: unknown = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list.filter(({ name, filters }) =>
      typeof name === 'string' && name.trim() && filters &&
      Object.keys(EMPTY_FILTERS).every(key => key === 'certTypes'
        ? Array.isArray(filters[key]) && filters[key].every((s: unknown) => typeof s === 'string')
        : typeof filters[key] === 'string'))
  } catch { return [] }
}
