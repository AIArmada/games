import { useEffect, useRef, useState } from 'react';
import { WebGLRenderer } from 'three';
import type { LocalGameProps } from '../../resources/js/features/games/contracts';
import { advance } from './rules';

const copy = {
    en: { player: 'Player', wins: 'wins!', turn: 'Turn', replay: 'Play again' },
    ms: { player: 'Pemain', wins: 'menang!', turn: 'Giliran', replay: 'Main lagi' },
};

export default function Local({ locale }: LocalGameProps) {
    const text = copy[locale];
    const canvas = useRef<HTMLCanvasElement>(null);
    const renderer = useRef<WebGLRenderer | null>(null);
    const [scores, setScores] = useState<[number, number]>([0, 0]);
    const [turn, setTurn] = useState<0 | 1>(0);
    const [winner, setWinner] = useState<0 | 1 | null>(null);

    useEffect(() => {
        if (!canvas.current) return;
        const created = new WebGLRenderer({ canvas: canvas.current, antialias: false });
        created.setSize(320, 180, false);
        renderer.current = created;
        return () => {
            created.dispose();
            created.forceContextLoss();
            renderer.current = null;
        };
    }, []);

    useEffect(() => {
        if (!renderer.current) return;
        renderer.current.setClearColor(winner !== null ? 0x196f62 : turn === 0 ? 0x2456a6 : 0xb3541e);
        renderer.current.clear();
    }, [scores, turn, winner]);

    function move(value: number) {
        if (winner !== null) return;
        const next = advance(scores[turn], value);
        setScores(turn === 0 ? [next, scores[1]] : [scores[0], next]);
        if (next === 5) setWinner(turn);
        else if (next > 5) setWinner(turn === 0 ? 1 : 0);
        else setTurn(turn === 0 ? 1 : 0);
    }

    function replay() {
        setScores([0, 0]);
        setTurn(0);
        setWinner(null);
    }

    return (
        <div>
            <canvas ref={canvas} data-testid="reach-five-webgl" aria-hidden="true" className="h-44 w-full" />
            {winner === null && (
                <p data-testid="reach-five-turn">
                    {text.turn}: {text.player} {turn + 1}
                </p>
            )}
            {([0, 1] as const).map((player) => (
                <p key={player}>
                    {text.player} {player + 1}:{' '}
                    <output data-testid={'reach-five-score-' + player}>{scores[player]}</output>
                </p>
            ))}
            {winner === null ? (
                [2, 3].map((value) => (
                    <button type="button" key={value} onClick={() => move(value)}>
                        +{value}
                    </button>
                ))
            ) : (
                <>
                    <p role="status">
                        {text.player} {winner + 1} {text.wins}
                    </p>
                    <button type="button" onClick={replay}>
                        {text.replay}
                    </button>
                </>
            )}
        </div>
    );
}
