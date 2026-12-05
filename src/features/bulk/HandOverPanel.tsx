import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Empty, Select, Spin } from 'antd'
import { LoadingOutlined, MinusCircleOutlined, ReloadOutlined, TeamOutlined, UserAddOutlined, UserOutlined } from '@ant-design/icons'
import { listAgents, type Agent, type Cheque } from '../../data/chequeRepo'
import type { MoveSpec } from '../MoveHost'
import { useStatusLabel } from '../useStatusLabel'
import { countCheques, planHandover, type HandoverStep } from './bulkActions'

export default function HandOverPanel({
  cheques,
  specFor,
  onConfirm,
}: {
  cheques: Cheque[]
  specFor: (c: Cheque) => MoveSpec
  onConfirm: (steps: HandoverStep[], agentId: string) => void
}) {
  const labelFor = useStatusLabel()
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [agentId, setAgentId] = useState<string>()

  const load = useCallback(() => {
    setError(null)
    listAgents()
      .then(setAgents)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load agents'))
  }, [])
  useEffect(load, [load])

  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={error}
        action={
          <Button size="small" icon={<ReloadOutlined />} onClick={load}>
            Retry
          </Button>
        }
      />
    )
  if (!agents)
    return (
      <div className="flex items-center justify-center gap-2 py-6" data-testid="agents-loading">
        <Spin indicator={<LoadingOutlined spin />} />
        <span>Loading agents…</span>
      </div>
    )
  if (agents.length === 0) return <Empty image={<TeamOutlined aria-hidden className="text-5xl text-muted" />} styles={{ image: { height: 56 } }} description="No agents yet" />

  const plan = agentId ? planHandover(cheques, agentId, specFor) : null
  return (
    <div className="flex flex-col gap-3" data-testid="handover-panel">
      <Select
        aria-label="Agent"
        prefix={<UserOutlined aria-hidden />}
        placeholder="Choose agent"
        value={agentId}
        onChange={setAgentId}
        options={agents.map((a) => ({ value: a.id, label: a.name }))}
      />
      {plan && (
        <div className="text-sm" data-testid="handover-plan">
          <div className="font-semibold">{countCheques(plan.steps.length)} will be handed over.</div>
          {plan.skipped.length > 0 && (
            <>
              <div className="mt-2 text-muted">{countCheques(plan.skipped.length)} skipped:</div>
              <ul className="m-0 list-none p-0">
                {plan.skipped.map(({ cheque, reason }) => (
                  <li key={cheque.id} className="flex gap-2 py-0.5">
                    <MinusCircleOutlined aria-hidden className="mt-1" />
                    <span>
                      {cheque.party} · {cheque.chequeNoNorm}:{' '}
                      {reason === 'held' ? 'already held by this agent' : `a cheque in “${labelFor(cheque.status)}” cannot be handed over`}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <Button
        type="primary"
        icon={<UserAddOutlined />}
        disabled={!plan || plan.steps.length === 0}
        onClick={() => plan && agentId && onConfirm(plan.steps, agentId)}
      >
        {plan ? `Hand over ${countCheques(plan.steps.length)}` : 'Hand over'}
      </Button>
    </div>
  )
}
