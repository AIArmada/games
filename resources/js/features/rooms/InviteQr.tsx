import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

interface Props {
    url: string;
    label: string;
}

export default function InviteQr({ url, label }: Props) {
    const matrix = useMemo(() => {
        const qr = qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        const size = qr.getModuleCount();
        const paths: string[] = [];
        for (let row = 0; row < size; row++) {
            for (let column = 0; column < size; column++) {
                if (qr.isDark(row, column)) paths.push('M' + column + ' ' + row + 'h1v1h-1z');
            }
        }
        return { size, path: paths.join('') };
    }, [url]);

    return (
        <svg
            role="img"
            aria-label={label}
            viewBox={'-4 -4 ' + (matrix.size + 8) + ' ' + (matrix.size + 8)}
            className="mx-auto w-full max-w-52 bg-white"
            shapeRendering="crispEdges"
            xmlns="http://www.w3.org/2000/svg"
        >
            <rect x="-4" y="-4" width={matrix.size + 8} height={matrix.size + 8} fill="white" />
            <path d={matrix.path} fill="black" />
        </svg>
    );
}
