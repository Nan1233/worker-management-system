import { useCallback, useEffect, useRef, useState } from "react";
import { getUnreadNotificationCount } from "../services/systemService";
import { isAuthRefreshInProgress, refreshAccessToken } from "../services/api";
import { getAccessToken } from "../utils/authStorage";

const POLL_INTERVAL_MS = 30_000;
const POLL_JITTER_MS = 10_000;
const MIN_REFRESH_GAP_MS = 5_000;
export const NOTIFICATION_COUNT_CHANGED_EVENT = "ktc:notification-count-changed";

function readCachedCount(): number {
    let value = 0;
    try { value = Number(sessionStorage.getItem("ktc_unread_notifications") || 0); } catch { /* storage unavailable */ }
    return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

export function publishNotificationCount(count: number) {
    const normalized = Math.max(0, Math.trunc(Number(count) || 0));
    try { sessionStorage.setItem("ktc_unread_notifications", String(normalized)); } catch { /* still notify mounted views */ }
    window.dispatchEvent(new CustomEvent(NOTIFICATION_COUNT_CHANGED_EVENT, { detail: normalized }));
}

export function useNotificationBadge(enabled = true) {
    const [unreadCount, setUnreadCount] = useState(readCachedCount);
    const loadingRef = useRef(false);
    const mountedRef = useRef(true);
    const pausedUntilRef = useRef(0);
    const lastStartedRef = useRef(0);

    const refresh = useCallback(async () => {
        if (
            !enabled ||
            loadingRef.current ||
            Date.now() < pausedUntilRef.current ||
            Date.now() - lastStartedRef.current < MIN_REFRESH_GAP_MS ||
            !navigator.onLine ||
            document.visibilityState !== "visible" ||
            isAuthRefreshInProgress() ||
            !getAccessToken()
        ) {
            return;
        }

        loadingRef.current = true;
        lastStartedRef.current = Date.now();
        try {
            const count = await getUnreadNotificationCount();
            if (mountedRef.current) publishNotificationCount(count);
        } catch (error: any) {
            if (mountedRef.current) publishNotificationCount(0);
            // 401 có thể xuất hiện trong khoảnh khắc backend vừa deploy. Tạm dừng
            // badge để không tạo bão request; interceptor giữ và refresh phiên.
            const status = Number(error?.response?.status);
            if (status === 429 || status === 503) {
                const retryAfter = Number(error?.response?.headers?.["retry-after"]);
                const cooldownMs = Number.isFinite(retryAfter) && retryAfter > 0
                    ? Math.max(POLL_INTERVAL_MS, retryAfter * 1000)
                    : 60_000;
                pausedUntilRef.current = Date.now() + cooldownMs + Math.floor(Math.random() * POLL_JITTER_MS);
            } else if (status === 401) {
                pausedUntilRef.current = Date.now() + 15_000;
                try {
                    await refreshAccessToken(true);
                    pausedUntilRef.current = 0;
                    const count = await getUnreadNotificationCount();
                    if (mountedRef.current) publishNotificationCount(count);
                } catch {
                    // Giữ phiên và chờ online/foreground thay vì tiếp tục polling.
                }
            }
        } finally {
            loadingRef.current = false;
        }
    }, [enabled]);

    useEffect(() => {
        mountedRef.current = true;
        const onCountChanged = (event: Event) => {
            const customEvent = event as CustomEvent<number>;
            setUnreadCount(Math.max(0, Math.trunc(Number(customEvent.detail) || 0)));
        };
        const onVisible = () => {
            if (document.visibilityState === "visible") void refresh();
        };
        let reconnectTimer: number | undefined;
        const onConnectionRestored = () => {
            window.clearTimeout(reconnectTimer);
            reconnectTimer = window.setTimeout(() => void refresh(), 300 + Math.floor(Math.random() * 4_700));
        };

        window.addEventListener(NOTIFICATION_COUNT_CHANGED_EVENT, onCountChanged);
        if (!enabled) {
            return () => {
                mountedRef.current = false;
                window.removeEventListener(NOTIFICATION_COUNT_CHANGED_EVENT, onCountChanged);
            };
        }
        window.addEventListener("ktc:connection-restored", onConnectionRestored);
        document.addEventListener("visibilitychange", onVisible);

        void refresh();
        const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS + Math.floor(Math.random() * POLL_JITTER_MS));

        return () => {
            mountedRef.current = false;
            window.clearInterval(timer);
            window.clearTimeout(reconnectTimer);
            window.removeEventListener(NOTIFICATION_COUNT_CHANGED_EVENT, onCountChanged);
            window.removeEventListener("ktc:connection-restored", onConnectionRestored);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [enabled, refresh]);

    return { unreadCount, refreshNotifications: refresh };
}
