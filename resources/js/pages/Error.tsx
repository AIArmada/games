interface Props {
    error: {
        status: number;
        message: string;
    };
}

export default function Error({ error }: Props) {
    return (
        <>
            <div className="glass-shell flex min-h-screen items-center justify-center px-6">
                <main className="glass-surface glass-surface-thick flex items-center gap-4 rounded-[1.75rem] px-6 py-5">
                    <span className="border-r border-[#102d32]/15 pr-4 text-lg font-medium">{error.status}</span>
                    <p className="text-sm">{error.message}</p>
                </main>
            </div>
        </>
    );
}
