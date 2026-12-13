import { CanvasTexture, SRGBColorSpace } from 'three';

export function facade() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 1024;
    const paint = canvas.getContext('2d');
    if (!paint) throw new Error('Canvas unavailable');
    paint.fillStyle = '#f8eed6';
    paint.fillRect(0, 0, 512, 1024);
    const glass = paint.createLinearGradient(0, 0, 0, 1024);
    glass.addColorStop(0, '#b5edff');
    glass.addColorStop(1, '#456780');
    for (let row = 0; row < 16; row++) {
        for (let col = 0; col < 8; col++) {
            const x = col * 64;
            const y = row * 64;
            paint.fillStyle = (row * 7 + col * 3) % 13 === 0 ? '#ffdf91' : glass;
            paint.fillRect(x + 5, y + 3, 54, 49);
            paint.fillStyle = '#365069';
            paint.fillRect(x + 5, y + 3, 54, 4);
            paint.fillRect(x + 31, y + 3, 2, 49);
        }
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}
