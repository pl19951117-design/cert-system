import { canAdmit, computeExamStats, EXAM_STATUS, isExamPassed, type ExamLike } from './exam-stats'

type Identity = { name?: string | null; idCard?: string | null }

export function matchExamPeople<T extends Identity>(exam: Identity, people: readonly T[]) {
  const card = exam.idCard?.trim().toUpperCase()
  const name = exam.name?.trim()
  const exact: T[] = [], sameName: T[] = []
  for (const p of people) {
    const personCard = p.idCard?.trim().toUpperCase()
    if (card && personCard) {
      if (card === personCard) exact.push(p)
    } else if (name && name === p.name?.trim()) sameName.push(p)
  }
  return { strong: exact.length > 0, matches: exact.length ? exact : sameName }
}

export function candidateCard(idCard: string | null) {
  const id = idCard?.trim()
  return id && id.length >= 4 ? '身份证尾号 ' + id.slice(-4) : '身份证待核对'
}

type GroupInput = ExamLike & { orgName: string | null; manager: string | null }

export function examRates(exams: readonly GroupInput[], dimension: 'orgName' | 'manager', year = '') {
  const groups = new Map<string, GroupInput[]>()
  for (const exam of exams) {
    const examYear = exam.regDate?.slice(0, 4) || 'undated'
    if (year && examYear !== year) continue
    const label = exam[dimension]?.trim() || '未填写'
    const rows = groups.get(label) ?? []
    rows.push(exam)
    groups.set(label, rows)
  }
  return [...groups.entries()].map(([label, rows]) => {
    const { total, pending, passed, certified, failed, passRate, decided } = computeExamStats(rows)
    return { label, total, pending, passed: passed + certified, failed, passRate: decided ? passRate : null }
  }).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'zh-Hans-CN'))
}

// 报名时可以直接关联在册人员，也可以先取证后准入。分别展示两项，避免推断完成顺序。
export function examProgress(exam: ExamLike) {
  const result = exam.isPassed === EXAM_STATUS.FAILED ? '未通过'
    : isExamPassed(exam.isPassed) ? '已通过' : '待考'
  const certificate = exam.isPassed === EXAM_STATUS.CERTIFIED ? '已取证'
    : exam.isPassed === EXAM_STATUS.PASSED ? '待取证' : '尚未取证'
  const person = exam.personId ? '已关联' : exam.certLinked ? '关联人员已删除' : canAdmit(exam) ? '待准入' : '未关联'
  return [
    ['报名', exam.regDate || '日期未填写'],
    ['考试', result],
    ['取证', certificate],
    ['人员库', person],
    ['证件入库', exam.certLinked ? '已生成' : '未生成'],
  ]
}
