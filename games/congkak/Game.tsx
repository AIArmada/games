import type { GameProps } from '../../resources/js/features/games/contracts';
import Board from './Board';

export default function Game(props: GameProps) {
    return <Board {...props} players={1} />;
}
