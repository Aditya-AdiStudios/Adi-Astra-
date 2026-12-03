import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import ErrorBoundary from "./components/ErrorBoundary";
import { registerSW } from "virtual:pwa-register";
import { installVersionAndChunkRecovery } from "./utils/versionCheck";
import "./index.css";

installVersionAndChunkRecovery();

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    if (typeof navigator === "undefined" || navigator.onLine) {
      updateSW(true).catch(() => {});
    }
  },
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    window.setInterval(() => {
      if (typeof navigator !== "undefined" && navigator.onLine && document.visibilityState === "visible") {
        registration.update().catch(() => {});
      }
    }, 5 * 60_000);
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
