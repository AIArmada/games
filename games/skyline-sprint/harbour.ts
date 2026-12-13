import { Vector3 } from 'three';

export function harbour(elevation: (distance: number) => number) {
    const towers = [];
    const roofs = [];
    for (let distance = 175; distance < 425; distance += 15) {
        for (const side of [-1, 1]) {
            const height = 16 + 11 * (1 + Math.sin(distance * 0.27 + side));
            const offset = side * (45 + Math.cos(distance * 0.31) * 7);
            const base = -1 - elevation(distance);
            towers.push({ distance, offset, height: base + height / 2, scale: new Vector3(9, height, 10) });
            roofs.push({ distance, offset, height: base + height, scale: new Vector3(9.4, 0.8, 10.4) });
        }
    }
    return { towers, roofs };
}
