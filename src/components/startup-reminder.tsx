'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Bell, BellOff } from 'lucide-react'
import { reminderBody, reminderKeys, shouldRemind } from '@/lib/work-reminders'
import type { WorkSummary } from '@/lib/work-items'

function read(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

function permission() {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

function subscribe(update: () => void) {
  window.addEventListener('focus', update)
  window.addEventListener('storage', update)
  window.addEventListener('work-preference', update)
  return () => {
    window.removeEventListener('focus', update)
    window.removeEventListener('storage', update)
    window.removeEventListener('work-preference', update)
  }
}

function usePreference(key: string) {
  return useSyncExternalStore(subscribe, () => read(key) === '1' ? 'off' : permission(), () => 'unsupported')
}

// 程序运行期间按用户、账套和业务日期去重。网络失败或系统拒绝通知时仍可用站内待办。
export function StartupReminder({ userId, account, summary, onOpen }: {
  userId: number; account: string; summary: WorkSummary | null; onOpen: () => void
}) {
  const { muted, shown } = reminderKeys(userId, account)
  const preference = usePreference(muted)
  const sent = useRef<string | null>(null)
  const active = useRef<Notification | null>(null)
  useEffect(() => () => {
    active.current?.close()
    active.current = null
  }, [])
  useEffect(() => {
    if (!summary || preference !== 'granted' || !reminderBody(summary)) {
      active.current?.close()
      active.current = null
      return
    }
    // 短暂延后，避免切换账套或卸载时发送上一页的消息。
    const timer = window.setTimeout(() => {
      if (!shouldRemind(summary, read(muted) === '1', sent.current ?? read(shown))) return
      try {
        const message = new Notification('证件管理系统 · 工作提醒', {
          body: reminderBody(summary), tag: 'cert-work-reminder',
        })
        active.current = message
        message.onclick = () => {
          window.focus()
          message.close()
          onOpen()
        }
        sent.current = summary.today
        localStorage.setItem(shown, summary.today)
      } catch { /* 系统通知或本地存储不可用时，保留站内提醒 */ }
    }, 400)
    return () => window.clearTimeout(timer)
  }, [summary, preference, shown, muted, onOpen])
  return null
}

export function ReminderSwitch({ userId, account }: {userId: number; account: string}) {
  const { muted } = reminderKeys(userId, account)
  const preference = usePreference(muted)
  const enabled = preference === 'granted'
  const [error, setError] = useState('')
  const toggle = useCallback(async () => {
    try {
      if (!enabled && permission() === 'default') await Notification.requestPermission()
      if (!enabled && permission() !== 'granted') {
        setError('请在系统或浏览器设置中允许通知')
      } else {
        if (enabled) localStorage.setItem(muted, '1')
        else localStorage.removeItem(muted)
        setError('')
      }
      window.dispatchEvent(new Event('work-preference'))
    } catch { setError('无法保存提醒偏好，请检查本机通知和存储权限') }
  }, [enabled, muted])
  const unavailable = preference === 'unsupported' || preference === 'denied'
  return (
    <div className="work-notification">
      <span role="status">{error || (unavailable ? '系统通知不可用，可在此查看待办' : '紧急事项每天提醒一次，仅限本机当前账套')}</span>
      <button type="button" onClick={toggle} disabled={unavailable} aria-pressed={enabled}>
        {enabled ? <Bell size={15} aria-hidden /> : <BellOff size={15} aria-hidden />}
        {enabled ? '已开启通知' : '开启通知'}
      </button>
    </div>
  )
}
