import Echo from 'laravel-echo';
import Pusher from 'pusher-js';
import type { Credentials } from './client';

export interface RealtimeEndpoint {
    key: string;
    host: string;
    port: number;
    scheme: 'http' | 'https';
}

export function subscribe(
    credentials: Credentials,
    endpoint: RealtimeEndpoint | null,
    onChange: () => void,
    onStatus: (connected: boolean) => void,
) {
    if (!endpoint) {
        onStatus(false);
        return () => {};
    }
    const { key, host, port, scheme } = endpoint;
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
            headers: { 'X-Party-Admission': credentials.channel, Accept: 'application/json' },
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
