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
