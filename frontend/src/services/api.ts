import { isAccessTokenExpired, shouldRefreshAccessToken } from "./accessTokenExpiry";
import axios, {
    AxiosHeaders
} from "axios";

import type {
    AxiosError,
    InternalAxiosRequestConfig
} from "axios";

import { API_BASE_URL, REQUEST_TIMEOUT_MS } from "../config/env";
import {
    isRetryableTransientFailure,
    transientRetryDelayMs,
    waitForTransientRetry,
} from "../utils/transientRequestPolicy";
import { emitRequestRetry } from "./requestRecoveryEvents";
import {
    AUTH_EPOCH_CHANGED_EVENT,
    CONNECTION_LOST_EVENT,
    CONNECTION_RESTORED_EVENT,
} from "./authRuntimeEvents";

import {
    bumpAuthEpoch,
    ACTIVE_AUTH_TAB_KEY,
    isActiveBrowserTab,
    clearAuthSession,
    clearCurrentTabAuthSession,
    clearLegacyRefreshToken,
    getAccessToken,
    getAuthEpoch,
    getAuthSessionId,
    getStoredUser,
    getRefreshToken,
    hasRefreshSessionHint,
    isElectronRuntime,
    saveAuthSession,
    setRefreshToken,
    supportsElectronRefreshTokenBody
} from "../utils/authStorage";

import type {
    AuthUser
} from "../utils/authStorage";

import {
    coordinateBrowserRefresh,
    type CoordinatedRefreshFailure,
    type CoordinatedRefreshSuccess
} from "./authRefreshCoordinator";

export const api = axios.create({
    baseURL: API_BASE_URL,
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
        "Content-Type": "application/json"
    },
    withCredentials: true
});

interface RetryableRequestConfig
    extends InternalAxiosRequestConfig {
    _retry?: boolean;
    _skipProactiveRefresh?: boolean;
    _authGeneration?: number;
    _transientRetryCount?: number;
}

interface RefreshResponse {
    success: boolean;
    token?: string;
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: string;
    user?: AuthUser;
}

const REFRESH_REQUEST_TIMEOUT_MS = 20_000;
const TRANSIENT_REFRESH_COOLDOWN_MS = 10_000;
const CROSS_TAB_LOGIN_MARKER_KEY = "ktcCrossTabAuthInvalidated";

let refreshPromise: Promise<string> | null = null;
let refreshAbortController: AbortController | null = null;
let authGeneration = getAuthEpoch();
let loginTransitionActive = false;
let transientRefreshBlockedUntil = 0;
let redirectingToLogin = false;
let crossTabAuthInvalidated = false;
let crossTabObservedEpoch = getAuthEpoch();

export function beginLoginTransition(): number {
    loginTransitionActive = true;
    crossTabAuthInvalidated = false;
    authGeneration = bumpAuthEpoch();
    crossTabObservedEpoch = authGeneration;
    refreshAbortController?.abort();
    refreshAbortController = null;
    refreshPromise = null;
    transientRefreshBlockedUntil = 0;
    return authGeneration;
}

export function finishLoginTransition(): void {
    loginTransitionActive = false;
}

export function isLoginTransitionActive(): boolean {
    return loginTransitionActive;
}

export function getAuthGeneration(): number {
    return authGeneration;
}

function staleSessionError(): Error {
    return new axios.CanceledError("Phản hồi thuộc phiên đăng nhập cũ đã bị hủy.");
}

function isConfirmedInvalidRefresh(error: unknown): boolean {
    if (!axios.isAxiosError(error)) return false;

    const status = error.response?.status;
    const data = error.response?.data as
        | { code?: string }
        | undefined;

    return (
        status === 400 ||
        status === 401 ||
        status === 403 ||
        data?.code === "REFRESH_TOKEN_INVALID" ||
        data?.code === "REFRESH_TOKEN_REUSE_DETECTED" ||
        data?.code === "REFRESH_TOKEN_RELOGIN_REQUIRED" ||
        data?.code === "SESSION_USER_DISABLED" ||
        data?.code === "REFRESH_TOKEN_EXPIRED" ||
        data?.code === "REFRESH_TOKEN_REVOKED"
    );
}

function redirectToLogin(): void {
    if (redirectingToLogin) return;

    redirectingToLogin = true;

    const currentRoute = window.location.hash.replace(/^#/, "") || "/";

    if (!/^\/login(?:\/|$)/.test(currentRoute)) {
        sessionStorage.setItem("redirectAfterLogin", currentRoute);
        window.location.replace(`${window.location.origin}${window.location.pathname.replace(/\/login\/?$/, "/")}#/login`);
    }
}

function invalidateSessionAndRedirect(): void {
    clearAuthSession();
    redirectToLogin();
}

function classifyRefreshFailure(error: unknown): CoordinatedRefreshFailure {
    if (isConfirmedInvalidRefresh(error)) {
        const data = axios.isAxiosError(error) ? error.response?.data as { code?: string; message?: string } | undefined : undefined;
        return { kind: "auth", code: data?.code, message: data?.message };
    }
    return { kind: "transient", message: error instanceof Error ? error.message : "Refresh tạm thời thất bại" };
}

async function performNetworkRefresh(): Promise<CoordinatedRefreshSuccess> {
    const refreshToken = getRefreshToken();
    const generationAtStart = authGeneration;
    const epochAtStart = getAuthEpoch();
    const sessionIdAtStart = getAuthSessionId();

    const requestController = new AbortController();
    refreshAbortController = requestController;
    let response: Awaited<ReturnType<typeof axios.post<RefreshResponse>>>;
    try {
        response = await axios.post<RefreshResponse>(
            `${API_BASE_URL}/auth/refresh`,
            refreshToken ? { refreshToken } : {},
            {
                timeout: REFRESH_REQUEST_TIMEOUT_MS,
                withCredentials: true,
                headers: { "Content-Type": "application/json" },
                signal: requestController.signal
            }
        );
    } finally {
        // A superseded refresh must not clear the controller for a newer one.
        if (refreshAbortController === requestController) {
            refreshAbortController = null;
        }
    }

    const newAccessToken = response.data.accessToken || response.data.token;
    if (!newAccessToken) throw new Error("Backend không trả về access token mới");

    if (
        generationAtStart !== authGeneration ||
        epochAtStart !== getAuthEpoch() ||
        loginTransitionActive ||
        (refreshToken && refreshToken !== getRefreshToken()) ||
        sessionIdAtStart !== getAuthSessionId()
    ) {
        throw new axios.CanceledError("Kết quả refresh thuộc phiên cũ đã bị bỏ qua.");
    }

    const currentUser = getStoredUser();
    const refreshedUser = response.data.user;
    if (currentUser && refreshedUser && currentUser.id !== refreshedUser.id) {
        clearCurrentTabAuthSession();
        throw new axios.CanceledError("Phiên làm mới thuộc tài khoản khác. Tab hiện tại đã được đăng xuất.");
    }

    if (supportsElectronRefreshTokenBody()) {
        if (!response.data.refreshToken) {
            throw new Error("ELECTRON_REFRESH_TOKEN_SUCCESSOR_MISSING");
        }
        try {
            setRefreshToken(response.data.refreshToken);
        } catch {
            clearAuthSession();
            redirectToLogin();
            throw new Error("ELECTRON_REFRESH_TOKEN_PERSIST_FAILED");
        }
    }

    saveAuthSession({
        accessToken: newAccessToken,
        user: refreshedUser,
        sessionId: sessionIdAtStart || undefined
    });
    clearLegacyRefreshToken();

    return {
        accessToken: newAccessToken,
        user: refreshedUser
    };
}

export async function refreshAccessToken(
    force = false
): Promise<string> {
    if (loginTransitionActive) {
        throw new Error("Đang chuyển tài khoản, tạm dừng làm mới phiên cũ.");
    }

    if (refreshPromise) {
        return refreshPromise;
    }

    if (!force && Date.now() < transientRefreshBlockedUntil) {
        throw new Error("Backend đang khởi động lại. Giữ nguyên phiên đăng nhập.");
    }

    // Bind every refresh result, including failures, to the auth generation
    // that initiated it. A late 401 from the previous account must not clear
    // a session created while the refresh request was in flight.
    const generationAtStart = authGeneration;
    const epochAtStart = getAuthEpoch();

    const coordinatedRefresh = async (): Promise<string> => {
        try {
            const result = isElectronRuntime()
                ? await performNetworkRefresh()
                : await coordinateBrowserRefresh(performNetworkRefresh, classifyRefreshFailure);
            transientRefreshBlockedUntil = 0;
            redirectingToLogin = false;
            return result.accessToken;
        } catch (error) {
            if (
                generationAtStart !== authGeneration ||
                epochAtStart !== getAuthEpoch() ||
                loginTransitionActive
            ) {
                throw new axios.CanceledError("Kết quả refresh thuộc phiên đăng nhập cũ đã bị bỏ qua.");
            }
            if (isConfirmedInvalidRefresh(error)) {
                invalidateSessionAndRedirect();
            } else {
                transientRefreshBlockedUntil = Date.now() + TRANSIENT_REFRESH_COOLDOWN_MS;
            }
            throw error;
        }
    };

    const pendingRefresh = coordinatedRefresh().finally(() => {
        // beginLoginTransition may detach this promise and a later account may
        // start another refresh before this older promise settles.
        if (refreshPromise === pendingRefresh) {
            refreshPromise = null;
        }
    });
    refreshPromise = pendingRefresh;

    return pendingRefresh;
}

export function isAuthRefreshInProgress(): boolean {
    return Boolean(refreshPromise);
}

export async function initializeAuthSession(): Promise<void> {
    if (loginTransitionActive) return;
    const currentRoute = window.location.hash.replace(/^#/, "") || "/";
    if (/^\/login(?:\/|$)/.test(currentRoute)) return;

    const accessToken = getAccessToken();
    const refreshToken = getRefreshToken();
    const canRestoreSession = Boolean(
        accessToken ||
        refreshToken ||
        (supportsElectronRefreshTokenBody() && hasRefreshSessionHint())
    );

    // May chua tung co phien dang nhap: khong probe /auth/refresh.
    if (!canRestoreSession) return;

    if (!accessToken || shouldRefreshAccessToken(accessToken)) {
        try {
            await refreshAccessToken(true);
        } catch (error) {
            if (isConfirmedInvalidRefresh(error)) throw error;
        }
    }
}

api.interceptors.request.use(
    async (
        config: InternalAxiosRequestConfig
    ): Promise<InternalAxiosRequestConfig> => {
        const retryableConfig =
            config as RetryableRequestConfig;
        authGeneration = getAuthEpoch();
        retryableConfig._authGeneration = authGeneration;
        const requestUrl = config.url || "";
        const isAuthRequest =
            requestUrl.includes("/auth/login") ||
            requestUrl.includes("/auth/refresh") ||
            requestUrl.includes("/auth/logout");

        // After another tab changes the account, this renderer is stale even
        // though localStorage now contains the newer tab's shared credentials.
        // Permit only a fresh login; never send the new account's token or let
        // a stale tab's logout/refresh mutate the active session.
        if ((crossTabAuthInvalidated || (getAccessToken() && !isActiveBrowserTab())) && !requestUrl.includes("/auth/login")) {
            return Promise.reject(staleSessionError());
        }

        // Storage events are delivered asynchronously. Also compare the shared
        // epoch immediately before any request so a tab cannot act as account A
        // in the gap between another tab switching to B and this event arriving.
        const currentEpoch = getAuthEpoch();
        if (currentEpoch !== crossTabObservedEpoch && !requestUrl.includes("/auth/login")) {
            crossTabObservedEpoch = currentEpoch;
            crossTabAuthInvalidated = true;
            refreshAbortController?.abort();
            refreshAbortController = null;
            refreshPromise = null;
            clearCurrentTabAuthSession();
            sessionStorage.setItem(CROSS_TAB_LOGIN_MARKER_KEY, "1");
            return Promise.reject(staleSessionError());
        }

        let accessToken = getAccessToken();
        if (
            !loginTransitionActive &&
            !isAuthRequest &&
            accessToken &&
            !retryableConfig._skipProactiveRefresh &&
            shouldRefreshAccessToken(accessToken)
        ) {
            try {
                accessToken = await refreshAccessToken();
            } catch (error) {
                // Nếu token đã hết hạn thì tuyệt đối không gửi request bằng
                // token cũ, vì sẽ tạo bão 401 trong lúc Render deploy/chuyển mạng.
                // Giữ nguyên phiên đăng nhập và chờ sự kiện online/reconnect.
                if (isAccessTokenExpired(accessToken)) {
                    return Promise.reject(error);
                }
                // Token chỉ sắp hết hạn nhưng vẫn còn hợp lệ: cho request hiện
                // tại tiếp tục; lần sau hệ thống sẽ thử refresh lại.
            }
        }

        config.headers = AxiosHeaders.from(config.headers || {});
        config.headers.delete("Authorization");

        if (accessToken && !isAuthRequest) {
            // Luôn ghi đè bằng token mới nhất trong storage. Không giữ token
            // đã được gắn vào config trước khi refresh hoàn tất.
            config.headers.set("Authorization", `Bearer ${accessToken}`);
        }

        // Keep one correlation ID across the original request and any Axios retry.
        // The backend validates this header and echoes it as X-Request-Id.
        if (!config.headers.get("X-Request-Id")) {
            const requestId = globalThis.crypto?.randomUUID?.()
                || `ktc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
            config.headers.set("X-Request-Id", requestId);
        }

        config.headers.set(
            "X-Frontend-Version",
            String(import.meta.env.VITE_BUILD_VERSION || "1.9.31")
        );

        return config;
    },
    (error: AxiosError) => Promise.reject(error)
);

api.interceptors.response.use(
    (response) => {
        const requestConfig = response.config as RetryableRequestConfig;
        const responseEpoch = getAuthEpoch();
        if (
            requestConfig._authGeneration !== undefined &&
            (
                requestConfig._authGeneration !== authGeneration ||
                requestConfig._authGeneration !== responseEpoch
            )
        ) {
            return Promise.reject(staleSessionError());
        }
        return response;
    },
    async (error: AxiosError) => {
        const originalRequest =
            error.config as
                | RetryableRequestConfig
                | undefined;

        if (!originalRequest) {
            return Promise.reject(error);
        }

        const responseEpoch = getAuthEpoch();
        if (
            originalRequest._authGeneration !== undefined &&
            (
                originalRequest._authGeneration !== authGeneration ||
                originalRequest._authGeneration !== responseEpoch
            )
        ) {
            return Promise.reject(staleSessionError());
        }

        const status = error.response?.status;
        const requestUrl = originalRequest.url || "";

        const transientRetryCount =
            originalRequest._transientRetryCount || 0;

        if (
            // The policy reads `response.status`, `code` and `retryCount`. Passing a flat
            // `{status}` object made `response` undefined, so EVERY failure (422/403/409/500...)
            // was treated as a dropped connection and the POST was replayed twice.
            isRetryableTransientFailure({
                response: error.response,
                code: error.code,
                retryCount: transientRetryCount,
            })
        ) {
            const method = String(originalRequest.method || "GET").toUpperCase();
            // A timeout/503 does not prove a mutation failed before commit.
            // Let the submission workflow handle its own idempotency/offline queue.
            if (!["GET", "HEAD", "OPTIONS"].includes(method) || axios.isCancel(error) || originalRequest.signal?.aborted) {
                return Promise.reject(error);
            }
            const retryAfter = String(error.response?.headers?.["retry-after"] || "").trim();
            const seconds = Number(retryAfter);
            const retryAfterMs = retryAfter && Number.isFinite(seconds)
                ? Math.max(0, seconds * 1000)
                : retryAfter ? Math.max(0, Date.parse(retryAfter) - Date.now()) : 0;
            // Do not silently retry before a long server cooldown expires.
            if (retryAfterMs > 15_000) return Promise.reject(error);
            const delayMs = Math.max(transientRetryDelayMs(transientRetryCount), Number.isFinite(retryAfterMs) ? retryAfterMs + Math.floor(Math.random() * 500) : 0);

            originalRequest._transientRetryCount =
                transientRetryCount + 1;

            emitRequestRetry({
                method: String(
                    originalRequest.method || "GET"
                ).toUpperCase(),
                path: requestUrl,
                delayMs,
                status,
            });

            await waitForTransientRetry(delayMs);
            if (originalRequest.signal?.aborted || originalRequest._authGeneration !== getAuthEpoch()) return Promise.reject(staleSessionError());
            return api.request(originalRequest);
        }
        const isAuthRequest =
            requestUrl.includes("/auth/login") ||
            requestUrl.includes("/auth/refresh") ||
            requestUrl.includes("/auth/logout");

        const denialCode = (error.response?.data as { code?: string } | undefined)?.code;
        if (status === 401 && denialCode === "SESSION_REPLACED" && !loginTransitionActive && !isAuthRequest) {
            sessionStorage.setItem("ktcSessionReplacedMessage", "Tài khoản đã đăng nhập ở tab hoặc thiết bị khác.");
            invalidateSessionAndRedirect();
            return Promise.reject(error);
        }

        if (
            status !== 401 ||
            originalRequest._retry ||
            isAuthRequest ||
            loginTransitionActive
        ) {
            return Promise.reject(error);
        }

        originalRequest._retry = true;
        originalRequest._skipProactiveRefresh = true;

        try {
            const newAccessToken =
                await refreshAccessToken(true);

            originalRequest.headers = AxiosHeaders.from(
                originalRequest.headers || {}
            );
            originalRequest.headers.delete("Authorization");
            originalRequest.headers.set(
                "Authorization",
                `Bearer ${newAccessToken}`
            );

            // Dùng request() để retry đúng config sau khi đã thay token.
            return api.request(originalRequest);
        } catch (refreshError) {
            return Promise.reject(refreshError);
        }
    }
);


// Heartbeat checks session ownership even while the UI is idle. API mutation
// endpoints already reject superseded JWTs immediately on the server.
const SESSION_HEARTBEAT_MS = 10_000;
if (typeof window !== "undefined") {
    window.setInterval(() => {
        if (loginTransitionActive || crossTabAuthInvalidated) return;
        const route = window.location.hash.replace(/^#/, "") || "/";
        if (/^\/login(?:\/|$)/.test(route) || !getAccessToken()) return;
        void api.get("/auth/session", { timeout: 8000, _skipProactiveRefresh: true } as any)
            .catch(() => { /* Network failures are not evidence of revocation. */ });
    }, SESSION_HEARTBEAT_MS);
}

// Khi PWA chuyển Wi-Fi/4G, trình duyệt có thể báo online trước khi
// đường truyền thật sự ổn định. Đợi ngắn rồi làm mới token một lần,
// sau đó phát sự kiện để các trang tự tải lại dữ liệu. Không xóa phiên
// nếu lần thử này thất bại do mạng hoặc Render đang khởi động.
let reconnectTimer: number | undefined;

function scheduleConnectionRestore(): void {
    window.clearTimeout(reconnectTimer);

    reconnectTimer = window.setTimeout(async () => {
        if (loginTransitionActive) return;
        const currentRoute = window.location.hash.replace(/^#/, "") || "/";
        if (/^\/login(?:\/|$)/.test(currentRoute)) return;
        if (!getAccessToken() && !getRefreshToken() && !hasRefreshSessionHint()) return;

        try {
            await refreshAccessToken(true);
            window.dispatchEvent(
                new CustomEvent(CONNECTION_RESTORED_EVENT)
            );
        } catch {
            // Giu nguyen phien; request tiep theo se thu lai.
        }
    }, 1200);
}

if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
        if (event.key?.startsWith(ACTIVE_AUTH_TAB_KEY) && getAccessToken() && !isActiveBrowserTab()) {
            crossTabAuthInvalidated = true;
            refreshAbortController?.abort();
            refreshAbortController = null;
            refreshPromise = null;
            clearCurrentTabAuthSession();
            sessionStorage.setItem("ktcSessionReplacedMessage", "Tài khoản đang được sử dụng ở tab khác.");
            sessionStorage.setItem(CROSS_TAB_LOGIN_MARKER_KEY, "1");
            const route = window.location.hash.replace(/^#/, "") || "/";
            if (!/^\/login(?:\/|$)/.test(route)) {
                window.location.replace(`${window.location.origin}${window.location.pathname}#/login`);
            }
            return;
        }
        if (event.key !== "ktcAuthEpoch") return;

        authGeneration = getAuthEpoch();
        crossTabObservedEpoch = authGeneration;
        crossTabAuthInvalidated = true;
        refreshAbortController?.abort();
        refreshAbortController = null;
        refreshPromise = null;
        transientRefreshBlockedUntil = 0;

        // authEpoch only changes when another tab logs in/logs out/switches
        // account. Immediately retire this tab's access token so an old user
        // cannot continue making authenticated requests until JWT expiry.
        clearCurrentTabAuthSession();
        sessionStorage.setItem(CROSS_TAB_LOGIN_MARKER_KEY, "1");
        window.dispatchEvent(new CustomEvent(AUTH_EPOCH_CHANGED_EVENT));

        const currentRoute = window.location.hash.replace(/^#/, "") || "/";
        if (!/^\/login(?:\/|$)/.test(currentRoute)) {
            window.location.replace(
                `${window.location.origin}${window.location.pathname}#/login`
            );
        }
    });

    window.addEventListener("online", scheduleConnectionRestore);

    window.addEventListener("offline", () => {
        window.dispatchEvent(
            new CustomEvent(CONNECTION_LOST_EVENT)
        );
    });
}

export default api;
