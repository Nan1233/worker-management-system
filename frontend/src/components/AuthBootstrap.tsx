import { useEffect, useState, type ReactNode } from "react";
import { initializeAuthSession } from "../services/api";
import { sendAccountHeartbeat } from "../services/systemService";
import {
  getAccessToken,
  claimActiveBrowserTab,
  getStoredUser,
  hasRefreshSessionHint,
  recoverUserFromAccessToken,
  supportsElectronRefreshTokenBody,
} from "../utils/authStorage";

function isLoginRoute(): boolean {
  const currentRoute = window.location.hash.replace(/^#/, "") || "/";
  return /^\/login(?:\/|$)/.test(currentRoute);
}

/**
 * Do not block the whole SPA when a valid browser session is already cached.
 * The session refresh still runs in the background. We only keep the old
 * blocking behaviour when there is a refresh-session hint but no access token
 * yet, because in that case PrivateRoute cannot safely decide the user role.
 */
function canRenderImmediately(): boolean {
  if (isLoginRoute()) return true;

  const accessToken = getAccessToken();
  if (!accessToken) return false;

  const storedUser = getStoredUser() || recoverUserFromAccessToken();
  return Boolean(storedUser);
}

export default function AuthBootstrap({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(() => {
    if (canRenderImmediately()) return true;

    // No previous session: let /login render immediately.
    // A refresh-only session still needs the bootstrap before protected routes.
    return !hasRefreshSessionHint() || !supportsElectronRefreshTokenBody() || isLoginRoute();
  });

  useEffect(() => {
    let active = true;
    if (getAccessToken() && !isLoginRoute()) claimActiveBrowserTab();

    const authStartMs = performance.now();
    const refreshOnly = !getAccessToken() && hasRefreshSessionHint() && supportsElectronRefreshTokenBody() && !isLoginRoute();
    console.info(`[KTC-STARTUP] AUTH_BOOTSTRAP_START refreshOnly=${refreshOnly}`);
    void initializeAuthSession().catch(() => undefined).finally(() => {
      console.info(`[KTC-STARTUP] AUTH_BOOTSTRAP_FINISHED durationMs=${Math.round(performance.now() - authStartMs)} refreshOnly=${refreshOnly}`);
      if (active) {
        setAuthReady(true);
        window.dispatchEvent(new CustomEvent("ktc:auth-ready"));
      }
    });

    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authReady) return;
    let controller: AbortController | null = null;
    let lastAttempt = 0;
    let unavailableUntil = 0;
    const pulse = async () => {
      if (document.hidden || !navigator.onLine || isLoginRoute() || !getAccessToken() || controller || Date.now() < unavailableUntil || Date.now()-lastAttempt < 55000) return;
      lastAttempt = Date.now();
      const request = new AbortController();
      controller = request;
      try {
        if (!(await sendAccountHeartbeat(request.signal))) unavailableUntil = Date.now()+300000;
      } catch { /* Presence is optional; never block the production form. */ }
      finally { if (controller === request) controller = null; }
    };
    const onSessionChange = () => {
      controller?.abort();
      controller = null;
      lastAttempt = 0;
      unavailableUntil = 0;
      void pulse();
    };
    const timer = window.setInterval(() => void pulse(), 60000);
    const first = window.setTimeout(() => void pulse(), 3000);
    const onVisible = () => { if (document.hidden) controller?.abort(); else void pulse(); };
    const onOnline = () => { void pulse(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("ktc:auth-epoch-changed", onSessionChange);
    window.addEventListener("hashchange", onOnline);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("ktc:auth-epoch-changed", onSessionChange);
      window.removeEventListener("hashchange", onOnline);
    };
  }, [authReady]);

  if (!authReady) {
    return <div className="app-loading" role="status">Đang khôi phục phiên đăng nhập…</div>;
  }

  return <>{children}</>;
}
