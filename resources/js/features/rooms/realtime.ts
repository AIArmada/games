import Echo from 'laravel-echo';
import Pusher from 'pusher-js';
import type { Credentials } from './client';

export function subscribe(
    credentials: Credentials,
    onChange: () => void,
    onStatus: (connected: boolean) => void,
) {
    const key = String(import.meta.env.VITE_REVERB_APP_KEY ?? '');
    const host = String(import.meta.env.VITE_REVERB_HOST ?? '');
    const scheme = String(import.meta.env.VITE_REVERB_SCHEME ?? '');
    const port = Number(import.meta.env.VITE_REVERB_PORT);
    if (!key || !host || !['http', 'https'].includes(scheme) || !Number.isInteger(port) || port < 1 || port > 65535) {
        onStatus(false);
        return () => {};
    }
    const echo = new Echo<'reverb'>({
        broadcaster: 'reverb',
        Pusher,
        key,
        wsHost: host,
        wsPort: port,
        wssPort: port,
        forceTLS: scheme === 'https',
        enabledTransports: ['ws', 'wss'],
        disableStats: true,
        withoutInterceptors: true,
        namespace: false,
        channelAuthorization: {
            endpoint: '/api/room-broadcast/auth',
            transport: 'ajax',
            headers: { Authorization: 'Bearer ' + credentials.token, Accept: 'application/json' },
        },
    });
    const stop = echo.connector.onConnectionChange((status) => {
        if (status !== 'connected') onStatus(false);
    });
    echo.private(credentials.channel)
        .listen('RoomChanged', onChange)
        .subscribed(() => {
            onStatus(true);
            onChange();
        })
        .error(() => {
            onStatus(false);
            onChange();
        });
    return () => {
        stop();
        echo.leave(credentials.channel);
        echo.disconnect();
    };
}
