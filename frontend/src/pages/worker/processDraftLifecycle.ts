type Ref<T> = { current: T };

// The caller owns the draft epoch and restore flag. Cancel only the timer,
// preserving the existing ordering in submit, duplicate completion and reset.
export function cancelProcessDraftAutosave(draftSaveTimerRef: Ref<number | null>): void {
    if (draftSaveTimerRef.current !== null) {
            window.clearTimeout(draftSaveTimerRef.current);
            draftSaveTimerRef.current = null;
        }
}
