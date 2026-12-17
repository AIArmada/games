import type { LocalGameProps } from '../../resources/js/features/games/contracts';
import Board from './Board';

export default function Local({ locale }: LocalGameProps) {
    return <Board locale={locale} players={2} />;
}
