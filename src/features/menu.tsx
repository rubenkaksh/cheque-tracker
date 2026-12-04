/** The move menu of one cheque: status targets from the transition table plus the actions that are not a status. */
import { CalendarOutlined, FileAddOutlined, ImportOutlined, ScheduleOutlined, UserAddOutlined } from '@ant-design/icons'
import type { ReactNode } from 'react'
import type { Cheque } from '../data/chequeRepo'
import { agentDrawingOn, colorFor, isTerminal, labelForRole, type ChequeStatus, type Role } from '../data/transitions'
import { moveOptions, type MoveSpec } from './MoveHost'
import { STATUS_ICONS } from './statusIcons'

export type MenuAction = 'return' | 'followup' | 'refollow' | 'newcheque' | 'handover'
export type MenuKey = ChequeStatus | MenuAction

export const ACTION_META: Record<MenuAction, { label: string; icon: ReactNode; color: string }> = {
  return: { label: 'Returned', icon: <ImportOutlined />, color: 'default' },
  followup: { label: 'Follow up, new date', icon: <CalendarOutlined />, color: 'blue' },
  refollow: { label: 'New follow up', icon: <ScheduleOutlined />, color: 'orange' },
  newcheque: { label: 'New cheque for the rest', icon: <FileAddOutlined />, color: 'purple' },
  handover: { label: 'Hand to agent', icon: <UserAddOutlined />, color: 'blue' },
}

export function isAction(k: MenuKey): k is MenuAction {
  return k in ACTION_META
}

export interface MenuLook {
  label: string
  icon: ReactNode
  color: string
  /** A final status: the menu asks for a confirm tap. */
  final: boolean
}

export function lookOf(k: MenuKey, role: Role | null | undefined): MenuLook {
  if (isAction(k)) return { ...ACTION_META[k], final: false }
  return { label: labelForRole(k, role), icon: STATUS_ICONS[k], color: colorFor(k), final: isTerminal(k) }
}

export interface MenuEntry {
  key: MenuKey
  via?: ChequeStatus[]
}

/** Every entry for this cheque and role, status targets first. */
export function menuEntries(cheque: Cheque, role: Role | null | undefined, spec: MoveSpec): MenuEntry[] {
  const out: MenuEntry[] = moveOptions(spec).map((o) => ({ key: o.status, via: o.via }))
  if (role !== 'admin' && role !== 'agent') return out
  // a part-paid cheque takes further part payments by receipt: there is no partial_cash -> partial_cash move
  if (cheque.status === 'partial_cash' && spec.allowedTo.includes('closed_full_cash')) out.unshift({ key: 'partial_cash' })
  const add = (key: MenuAction) => out.push({ key })
  const on = agentDrawingOn()
  const recovery = cheque.status === 'bounced' || cheque.status === 'partial_cash'
  if (cheque.status === 'with_agent' && on) {
    if (cheque.agentId) add('return')
    add('followup')
  }
  if (recovery) {
    if (on && cheque.agentId) add('return')
    // a new cheque date takes a bounced cheque back to New; it needs an agent to be New with
    if (on && cheque.status === 'bounced' && cheque.agentId) add('followup')
    add('refollow')
    if (on) add('newcheque')
    if (role === 'admin') add('handover')
  }
  return out
}
