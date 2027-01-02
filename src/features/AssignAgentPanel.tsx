import DataViewState from './DataViewState'
import { useEffect, useState } from 'react'
import { Alert, Button, Select, message } from 'antd'
import { listAgents, transitionCheque, updateCheque, type Agent, type Cheque } from '../data/chequeRepo'

/**
 * Admin: name the agent who holds a cheque.
 * - Bounced / part-paid: hand to an agent for recovery, or keep on Hold (no agent).
 * - Already with_agent: change the agent (no hold: with_agent needs an agent).
 * - moveTo 'with_agent': hand an office cheque to an agent; sets agent_id, then moves the status.
 * Uses update_cheque (agent_id) and transition_cheque.
 */
export default function AssignAgentPanel({
  cheque,
  moveTo,
  onDone,
}: {
  cheque: Cheque
  moveTo?: 'with_agent'
  onDone: () => void
}) {
  const [agents, setAgents] = useState<Agent[]>([])
  const [agentId, setAgentId] = useState<string | undefined>(moveTo ? undefined : cheque.agentId)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const needsAgent = moveTo === 'with_agent' || cheque.status === 'with_agent'

  useEffect(() => {
    setLoading(true)
    setError(null)
    listAgents()
      .then(setAgents)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load agents'))
      .finally(() => setLoading(false))
  }, [reload])

  async function save(id: string | null) {
    setError(null)
    setSaving(true)
    try {
      let version = cheque.version
      if ((id ?? null) !== (cheque.agentId ?? null)) version = await updateCheque(cheque.id, version, { agentId: id })
      if (moveTo) await transitionCheque(cheque.id, moveTo, version)
      const name = agents.find((a) => a.id === id)?.name
      message.success(id ? `${cheque.party}: with ${name ?? 'agent'}` : `${cheque.party}: kept on hold`)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update cheque')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div data-testid="assign-agent-panel" className="flex flex-col gap-3">
      <div className="text-sm text-muted">
        {cheque.party}, cheque {cheque.chequeNoNorm}.{' '}
        {needsAgent
          ? 'Choose the agent who has this cheque.'
          : 'An agent follows up with the party and adds remarks; with no agent the cheque stays on hold at the office.'}
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      {loading ? <DataViewState kind="loading" title="Loading agents" /> : error ? <DataViewState kind="error" title="Couldn’t load agents" detail={error} onRetry={() => setReload((n) => n + 1)} /> : agents.length === 0 ? <DataViewState kind="empty" title="No agents available" /> : <Select
        aria-label="Agent"
        placeholder="Choose agent"
        value={agentId}
        onChange={setAgentId}
        options={agents.map((a) => ({ value: a.id, label: a.name }))}
      />}
      <div className="flex gap-2">
        <Button
          type="primary"
          loading={saving}
          disabled={!agentId || (!moveTo && agentId === cheque.agentId)}
          onClick={() => void save(agentId ?? null)}
        >
          Hand to agent
        </Button>
        {!needsAgent && (
          <Button loading={saving} disabled={!cheque.agentId} onClick={() => void save(null)}>
            Keep on hold (no agent)
          </Button>
        )}
      </div>
    </div>
  )
}
