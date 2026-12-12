import packageMetadata from "../../package.json";

const desktopDisplayVersion = import.meta.env.VITE_KTC_BUNDLED_FE === "1" ? String(import.meta.env.VITE_KTC_DESKTOP_DISPLAY_VERSION || "") : "";
export const FRONTEND_VERSION = desktopDisplayVersion || packageMetadata.version;
export const FRONTEND_COMMIT_SHA = String(import.meta.env.VITE_COMMIT_SHA || "local");
export const API_VERSION = String(import.meta.env.VITE_API_VERSION || "1");
export const VITE_BUILD_VERSION = String(desktopDisplayVersion || import.meta.env.VITE_BUILD_VERSION || FRONTEND_VERSION);
