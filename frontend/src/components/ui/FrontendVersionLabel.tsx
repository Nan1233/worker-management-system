import { FRONTEND_VERSION } from "../../config/version";
import "./FrontendVersionLabel.css";

export function FrontendVersionLabel({ mobileOnly = false }: { mobileOnly?: boolean }) {
  return <small className={mobileOnly ? "ktc-frontend-version ktc-frontend-version-mobile" : "ktc-frontend-version"} aria-label={`Phiên bản giao diện ${FRONTEND_VERSION}`}>v{FRONTEND_VERSION}</small>;
}
