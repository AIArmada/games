const assets = import.meta.glob<string>('../../../../games/*/thumbnail.svg', {
    eager: true,
    import: 'default',
    query: '?url',
});

export function thumbnailFor(id: string) {
    return assets['../../../../games/' + id + '/thumbnail.svg'];
}
