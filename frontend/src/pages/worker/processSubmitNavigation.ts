// A completed submission may leave the toast visible briefly, but it must
// never redirect a different route (or a later mount of the same route).
export function scheduleProcessSubmitReturn(
    isCurrent: () => boolean,
    navigate: () => void,
    schedule: (callback: () => void, delay: number) => unknown,
): void {
    if (!isCurrent()) return;
    schedule(() => { if (isCurrent()) navigate(); }, 900);
}
