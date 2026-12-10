import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "./components/ui";
import { App } from "./App";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/sora";
import "./index.css";
import { installPointerEffects } from "./lib/pointer";

installPointerEffects();

// After a deploy, a tab opened before it may ask for page files that no longer exist, which left a blank page.
// Load the new version instead (once per minute, so a real outage can't loop).
const reloadForNewVersion = () => {
  const last = Number(sessionStorage.getItem("eszy-reloaded-at") ?? 0);
  if (Date.now() - last < 60_000) return false;
  sessionStorage.setItem("eszy-reloaded-at", String(Date.now()));
  window.location.reload();
  return true;
};
window.addEventListener("vite:preloadError", (e) => { if (reloadForNewVersion()) e.preventDefault(); });
(window as any).__eszyReload = reloadForNewVersion;

const qc = new QueryClient({ defaultOptions: { queries: { retry: (n, e: any) => n < 2 && (e?.status ?? 500) >= 500, refetchOnWindowFocus: false } } });
const consolePath = "/platform-console";
const { hostname, pathname } = window.location;
const useConsolePath = !hostname.startsWith("admin.")
  && (pathname === consolePath || pathname.startsWith(`${consolePath}/`));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter basename={useConsolePath ? consolePath : undefined}>
        <ToastProvider>
          <App openConsole={useConsolePath} />
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
