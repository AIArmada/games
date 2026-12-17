import type { Locale } from '../games/contracts';
import type { CompletedRound } from './client';
import { partyCopy } from './copy';

interface Props {
    result: CompletedRound;
    title: string;
    ownId: string | null;
    locale: Locale;
}

export default function RoundScoreboard({ result, title, ownId, locale }: Props) {
    const copy = partyCopy[locale];
    const outcome = result.outcome;
    return (
        <section
            className="glass-surface grid gap-3 rounded-2xl bg-[#e4f1ed] p-4 backdrop-filter-none [-webkit-backdrop-filter:none]"
            aria-label={copy.roundResults}
            data-testid="round-scoreboard"
        >
            <h3 className="text-xl font-black">
                {copy.roundResults}: {title}
            </h3>
            <p className="text-sm">{copy.privateResults}</p>
            {outcome.relationship === 'competitive' && (
                <table className="w-full text-left">
                    <thead>
                        <tr>
                            <th scope="col">{copy.rankLabel}</th>
                            <th scope="col">{copy.playerLabel}</th>
                            <th scope="col" className="text-right">
                                {copy.scoreLabel}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {outcome.scores.map((score) => (
                            <tr
                                key={score.id}
                                className="border-b border-[#196f62]/15"
                                data-testid={'round-rank-' + score.number}
                            >
                                <td className="py-2 font-bold tabular-nums">{score.rank}</td>
                                <td>
                                    {copy.playerLabel} {score.number}
                                    {ownId === score.id ? ' · ' + copy.you : ''}
                                </td>
                                <td className="text-right font-bold tabular-nums">{score.score}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {outcome.relationship === 'cooperative' && (
                <div className="rounded-xl border border-[#196f62]/10 bg-white p-3">
                    <p className="font-bold">
                        {outcome.progress >= outcome.goal ? copy.goalReached : copy.goalNotReached}
                    </p>
                    <p className="tabular-nums">
                        {outcome.progress}/{outcome.goal}
                    </p>
                    <p className="text-sm">
                        {outcome.players.map((player) => copy.playerLabel + ' ' + player.number).join(', ')}
                    </p>
                </div>
            )}
            {outcome.relationship === 'team' && (
                <>
                    <p className="font-bold">
                        {outcome.winner === null ? copy.roundDraw : copy.roundWinner + ' ' + outcome.winner}
                    </p>
                    {outcome.teams.map((team) => (
                        <div key={team.number} className="rounded-xl border border-[#196f62]/10 bg-white p-3">
                            <p className="font-bold">
                                {copy.playlistTeam} {team.number}: {team.score}
                            </p>
                            <p className="text-sm">
                                {team.players.map((player) => copy.playerLabel + ' ' + player.number).join(', ')}
                            </p>
                        </div>
                    ))}
                </>
            )}
        </section>
    );
}
