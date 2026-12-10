import { Component, type ReactNode } from "react";

/**
 * Keeps one broken page from blanking the app. A page whose files belong to an older deploy loads the new version;
 * anything else shows what went wrong with a way to try again, instead of an empty screen.
 */
export class PageErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) {
    if (/dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(error?.message ?? "")) (window as any).__eszyReload?.();
    console.error(error);
  }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div className="mx-auto mt-16 max-w-md rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 text-center">
        <p className="text-[15px] font-bold">This page couldn't open</p>
        <p className="mt-1.5 text-[13px] text-[var(--muted)]">Reloading usually fixes it, especially right after an update.</p>
        <p className="mt-3 break-words rounded-lg bg-[var(--bg)] px-3 py-2 text-left font-mono text-[11.5px] text-[var(--muted)]">{e.message}</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white">Reload</button>
      </div>
    );
  }
}
