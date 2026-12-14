// A new load invalidates and cancels its predecessor, even when a transport
// ignores AbortSignal. State commits must additionally check isCurrent().
export function createDashboardRequestGate() {
  let active: AbortController | null = null;
  function cancel() {
    const previous = active;
    active = null;
    previous?.abort();
  }
  function start() {
    cancel();
    const controller = new AbortController();
    active = controller;
    return {
      signal: controller.signal,
      isCurrent: () => active === controller && !controller.signal.aborted,
    };
  }
  return { start, cancel };
}
