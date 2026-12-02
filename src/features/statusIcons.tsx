import {
  BankOutlined,
  DollarOutlined,
  FlagOutlined,
  HomeOutlined,
  PieChartOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  RollbackOutlined,
  ShopOutlined,
  StopOutlined,
  SwapOutlined,
  UserOutlined,
} from '@ant-design/icons'
import type { ReactNode } from 'react'
import type { ChequeStatus, HistoryStatus } from '../data/transitions'

/** One icon per status, so the status wheel reads at a glance. */
export const STATUS_ICONS: Record<ChequeStatus, ReactNode> = {
  with_agent: <UserOutlined />,
  paid_at_office: <ShopOutlined />,
  in_office: <HomeOutlined />,
  deposited: <BankOutlined />,
  bounced: <RollbackOutlined />,
  enquiry: <QuestionCircleOutlined />,
  closed_full_cash: <DollarOutlined />,
  partial_cash: <PieChartOutlined />,
  replaced: <SwapOutlined />,
  redeposit: <ReloadOutlined />,
  bad_debt: <StopOutlined />,
  party_flagged: <FlagOutlined />,
}

/** Icon for a history row: the three removed statuses (old events only) get a neutral one. */
export function iconFor(status: HistoryStatus): ReactNode {
  return (STATUS_ICONS as Partial<Record<HistoryStatus, ReactNode>>)[status] ?? <QuestionCircleOutlined />
}
