import { useState } from 'react';
import { advance } from './rules';

export default function Game({ locale }: { locale: 'en' | 'ms' }) {
    const [score, setScore] = useState(0);
    const [win, loss, replay] =
        locale === 'ms' ? ['Tepat!', 'Terlalu tinggi', 'Main lagi'] : ['Exact!', 'Too high', 'Play again'];
    return (
        <div>
            <output>{score < 5 ? score : score === 5 ? win : loss}</output>
            {score < 5 ? (
                [2, 3].map((move) => (
                    <button type="button" key={move} onClick={() => setScore((value) => advance(value, move))}>
                        +{move}
                    </button>
                ))
            ) : (
                <button type="button" onClick={() => setScore(0)}>
                    {replay}
                </button>
            )}
        </div>
    );
}
