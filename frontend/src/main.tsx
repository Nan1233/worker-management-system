import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";

import App from "./App";
import "./pages/worker/ProcessPage.layout-legacy.css";
import "./pages/worker/ProcessPage.form-controls.css";
import "./pages/worker/ProcessPage.ui-redesign.css";
import "./pages/worker/NonProductWorkPage.consistency.css";
import "./pages/manager/ApprovedReportsPresentation.css";
import "./pages/manager/ManagementReportFilters.css";
import "./pages/manager/ReportsDetailCompact.css";
import "./pages/manager/PendingReportActiveRow.css";
import "./pages/manager/PendingReportDetailFocus";
import "./pages/manager/PendingApprovedSearchSingleIcon.css";
import "./styles/ManagementUnified.css";
import { ToastProvider } from "./components/feedback/ToastProvider";
import AuthBootstrap from "./components/AuthBootstrap";
import AppErrorBoundary from "./components/system/AppErrorBoundary";
import OfflineReportSync from "./components/system/OfflineReportSync";
import { initializeReliableReportRecovery } from "./services/reliableReportJournal";
import "./ui-polish.css";
import "./admin-worker-password-override.css";
import "./config/workerAccountPolicy";
import "./utils/reportNumberInputFix";
import "./utils/personnelCapacityPolicy";
import "./utils/reportOverStandardHighlight";
import { initializeProductivityWarning75 } from "./utils/productivityWarning75";
import { FRONTEND_VERSION, FRONTEND_COMMIT_SHA } from "./config/version";

// KTC currently uses a single enterprise-light visual system.
// Do not inherit the OS/browser dark-mode preference: several native controls
// (checkboxes/selects) otherwise become dark even when the application UI is light.
const resolvedTheme = "light";
try { localStorage.setItem("ktcTheme", resolvedTheme); } catch { /* optional preference must not prevent mount */ }
document.documentElement.dataset.theme = resolvedTheme;
document.documentElement.style.colorScheme = resolvedTheme;

const isNativeCapacitor = Boolean(
    (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
);

if (/^\/(?:login|(?:worker|manager|lead|admin|admin-ops)\/profile)\/?$/.test(window.location.pathname)) {
    const route = window.location.hash || `#${window.location.pathname.replace(/\/$/, "")}${window.location.search}`;
    window.history.replaceState(null, "", `${window.location.origin}/${route}`);
}

// Install the durable report journal before React mounts any worker page.
// This guarantees that every POST /production-temp is recorded locally before
// the request is allowed onto the network, including CVK and all normal processes.
initializeReliableReportRecovery();
initializeProductivityWarning75();

ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <AppErrorBoundary>
            <ToastProvider>
                <OfflineReportSync />
                <AuthBootstrap>
                    <HashRouter>
                        <App />
                    </HashRouter>
                </AuthBootstrap>
            </ToastProvider>
        </AppErrorBoundary>
    </React.StrictMode>
);

if (!isNativeCapacitor && import.meta.env.VITE_KTC_BUNDLED_FE !== "1" && "serviceWorker" in navigator && import.meta.env.PROD && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((registration) => {
            registration.update().catch(() => undefined);
            window.setInterval(() => registration.update().catch(() => undefined), 6 * 60 * 60 * 1000);
        }).catch((error) => {
            console.warn("Không thể đăng ký PWA service worker:", error);
        });
    });
}

// Run diagnostics strictly AFTER the frontend load and initial paint.
// Dynamic import keeps telemetry code and network requests outside the startup path.
if ((window as Window & { ktcDesktop?: { isDesktop?: boolean } }).ktcDesktop?.isDesktop) {
  const afterPaint = () => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        // Notify Electron after the first visible frames, before any telemetry I/O.
        (window as Window & { ktcDesktop?: { markFrontendPaint?: () => void } }).ktcDesktop?.markFrontendPaint?.();
        window.setTimeout(() => {
          void import("./services/desktopStartupTelemetry")
            .then(({ uploadDesktopStartupTelemetry }) => uploadDesktopStartupTelemetry())
            .catch(() => undefined);
        }, 1500);
      });
    });
  };
  if (document.readyState === "complete") afterPaint();
  else window.addEventListener("load", afterPaint, { once: true });
}

console.info(`[KTC] frontendVersion=${FRONTEND_VERSION} commitSha=${FRONTEND_COMMIT_SHA}`);

// A deployment can keep the same semantic frontend version while changing code.
// Key the one-time reload guard by commit too, so an old session marker cannot
// suppress controllerchange after a new build has taken control.
const frontendBuildId = `${FRONTEND_VERSION}:${FRONTEND_COMMIT_SHA}`;
let controllerReloaded = false;
if (!isNativeCapacitor && "serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (controllerReloaded || sessionStorage.getItem("ktc_sw_reloaded") === frontendBuildId) return;
    controllerReloaded = true;
    sessionStorage.setItem("ktc_sw_reloaded", frontendBuildId);
    window.dispatchEvent(new CustomEvent("ktc:update-available"));
    window.location.reload();
  });
}