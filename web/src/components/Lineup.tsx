import type { PlayerRow } from '../lib/plan.ts'
import { Agent } from './Agent.tsx'

/** Who played which agent, with a line for each agent. */
export function Lineup({ players, label }: { players: PlayerRow[]; label: (player: string) => string }) {
  return (
    <table className="lineup">
      <thead>
        <tr>
          <th scope="col">Player</th>
          <th scope="col">Agent</th>
          <th scope="col">Rounds</th>
        </tr>
      </thead>
      {players.map(({ player, agents }) => (
        <tbody key={player}>
          {agents.map(({ agent, rounds }, i) => (
            <tr key={agent}>
              {i === 0 && (
                <th scope="rowgroup" rowSpan={agents.length}>
                  {label(player)}
                </th>
              )}
              <td>
                <Agent agent={agent} />
              </td>
              <td>{rounds}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  )
}
