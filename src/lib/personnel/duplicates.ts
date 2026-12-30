import type { Person } from './types'

type DuplicatePerson = Pick<Person, 'id' | 'name' | 'idCard'> & {
  certificates: { id: number; certNo: string | null }[]
}

export type DuplicateCheck = {
  personId?: number
  idCard?: string
  certificates?: { id?: number; certNo?: string }[]
}

export const normalizedNumber = (s?: string | null) => s?.normalize('NFKC').replace(/\s/g, '').toUpperCase() || ''

/** 保留历史重复记录，提示交给操作员判断。 */
export function findDuplicates(people: DuplicatePerson[], input: DuplicateCheck): string[] {
  const idCard = normalizedNumber(input.idCard)
  const certs = (input.certificates ?? []).filter(c => normalizedNumber(c.certNo))
  const warnings = new Set<string>()
  const supplied = new Set<string>()
  for (const c of certs) {
    const value = normalizedNumber(c.certNo)
    if (supplied.has(value)) warnings.add('本次填写的证件编号有重复')
    supplied.add(value)
  }
  for (const p of people) {
    if (idCard && p.id !== input.personId && normalizedNumber(p.idCard) === idCard) {
      warnings.add(`身份证号与 ${p.name}（#${p.id}）重复`)
    }
    for (const c of p.certificates) {
      if (p.id === input.personId && certs.some(newCert => newCert.id === c.id)) continue
      if (supplied.has(normalizedNumber(c.certNo))) warnings.add(`证件编号与 ${p.name}（#${p.id}）重复`)
    }
  }
  return [...warnings]
}

export function duplicateIds(people: DuplicatePerson[], includeCards = true) {
  const matches = new Set<number>()
  const first = new Map<string, number>()
  function check(value: string | null, key: string, id: number) {
    const number = normalizedNumber(value)
    if (!number) return
    const previous = first.get(key + number)
    if (previous !== undefined) {
      matches.add(previous)
      matches.add(id)
    } else first.set(key + number, id)
  }
  for (const person of people) {
    if (includeCards) check(person.idCard, 'id:', person.id)
    for (const cert of person.certificates) check(cert.certNo, 'no:', person.id)
  }
  return matches
}
