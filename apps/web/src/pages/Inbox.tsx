import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AtSign, CheckCheck, Circle, CornerDownRight, Inbox as InboxIcon, ListTodo, MailOpen, MessageSquareReply, Send } from "lucide-react";
import { get, post } from "../lib/api";
import { useSession } from "../lib/session";
import { Avatar } from "../components/Avatar";
import { MentionBox, Reactions, useMentionable } from "../components/Comments";
import { RichText, TaggedText, plainText } from "../components/RichEditor";
import { Button, Empty, PageHeader, Spinner, cx, useToast } from "../components/ui";

type Kind = "all" | "mention" | "reply" | "assigned";
const KINDS: { id: Kind; label: string; icon: ReactNode; tone: string }[] = [
  { id: "all", label: "All", icon: <InboxIcon />, tone: "#7c3aed" },
  { id: "mention", label: "Mentions", icon: <AtSign />, tone: "#db2777" },
  { id: "reply", label: "Replies", icon: <MessageSquareReply />, tone: "#2563eb" },
  { id: "assigned", label: "My tasks", icon: <ListTodo />, tone: "#ea580c" },
];
const WHY: Record<string, string> = { mention: "mentioned you", reply: "replied in your thread", assigned: "commented on your task" };
/** A mention outside a comment says where it was written. */
const why = (r: any) => (r.source ? `mentioned you in the ${r.source}` : WHY[r.kind]);
/** The item's own address: its comment, or the item itself when it wasn't a comment. */
const keyOf = (r: any): string => r.comment_id ?? r.id;
const ago = (at: string) => {
  const m = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (m < 1) return "now"; if (m < 60) return `${m}m`; if (m < 1440) return `${Math.round(m / 60)}h`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

/**
 * Everyone's inbox, like ClickUp's: comments where someone tagged you, replies in threads you're part of, and comments on
 * tasks assigned to you. Open one to read the thread, react, or reply without leaving the page.
 */
export function InboxPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [kind, setKind] = useState<Kind>("all");
  const [unread, setUnread] = useState(false);
  const q = useQuery({ queryKey: ["inbox", kind, unread], queryFn: () => get<any[]>(`/inbox?kind=${kind}${unread ? "&unread=1" : ""}`), refetchInterval: 60_000 });
  const counts = useQuery({ queryKey: ["inbox", "count"], queryFn: () => get<{ unread: number; mentions: number }>("/inbox/count"), refetchInterval: 60_000 });
  const rows = q.data ?? [];
  const sel = params.get("c");
  const open = rows.find((r) => keyOf(r) === sel) ?? null;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["inbox"] }); qc.invalidateQueries({ queryKey: ["notifications"] }); };
  const mark = async (ids: string[] | undefined, read = true) => { await post("/inbox/read", { ids, read }); refresh(); };
  // Opening an item marks it read.
  useEffect(() => { if (open && !open.read_at) mark([open.id]); }, [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!sel && rows.length && window.innerWidth >= 1024) setParams({ c: keyOf(rows[0]) }, { replace: true }); }, [rows.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid gap-4">
      <PageHeader title="Inbox" sub="Mentions, replies and comments on your tasks." actions={<>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium"><input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} className="accent-[var(--brand)]" />Unread only</label>
          <Button size="sm" variant="secondary" disabled={!counts.data?.unread} onClick={() => mark(undefined)}><CheckCheck />Mark all read</Button>
        </>} />

      <div className="grid min-h-[calc(100vh-8rem)] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col border-b border-[var(--line)] lg:border-b-0 lg:border-r">
          <div className="scrollbar-none flex gap-0.5 overflow-x-auto border-b border-[var(--line)] p-2">
            {KINDS.map((k) => (
              <button key={k.id} type="button" onClick={() => setKind(k.id)}
                className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] font-semibold transition [&>svg]:size-3.5", kind === k.id ? "text-white" : "text-[var(--muted)] hover:bg-[var(--bg)] hover:text-[var(--text)]")}
                style={kind === k.id ? { background: k.tone } : undefined}>
                {k.icon}{k.label}
                {k.id === "mention" && !!counts.data?.mentions && <span className={cx("rounded-full px-1.5 text-[10.5px] font-bold", kind === k.id ? "bg-white/25" : "bg-[#db2777] text-white")}>{counts.data.mentions}</span>}
                {k.id === "all" && !!counts.data?.unread && <span className={cx("rounded-full px-1.5 text-[10.5px] font-bold", kind === k.id ? "bg-white/25" : "bg-[#7c3aed] text-white")}>{counts.data.unread}</span>}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin lg:max-h-[calc(100vh-16rem)]">
            {q.isLoading ? <Spinner /> : !rows.length ? (
              <div className="p-6"><Empty title={unread ? "You're all caught up" : "Nothing here yet"}>When someone types @{"your name"} in a comment, note, description, task or call, replies to you, or comments on your task, it shows up here.</Empty></div>
            ) : rows.map((r) => {
              const k = KINDS.find((x) => x.id === r.kind)!;
              return (
                <button key={r.id} type="button" onClick={() => setParams({ c: keyOf(r) })}
                  className={cx("relative flex w-full gap-3 border-b border-[var(--line)] px-4 py-3 text-left transition last:border-b-0", sel === keyOf(r) ? "bg-[var(--brand-soft)]" : "hover:bg-[var(--bg)]")}>
                  {!r.read_at && <span className="absolute left-1.5 top-5 size-2 rounded-full bg-[var(--brand)]" aria-label="Unread" />}
                  <span className="relative shrink-0">
                    <Avatar id={r.who_id ?? r.id} name={r.who ?? "?"} hasPhoto={r.who_photo} size={32} />
                    <span className="absolute -bottom-1 -right-1 grid size-4 place-items-center rounded-full text-white ring-2 ring-[var(--card)] [&>svg]:size-2.5" style={{ background: k.tone }}>{k.icon}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={cx("truncate text-[13px]", !r.read_at && "font-bold")}><b>{r.who}</b> <span className="font-normal text-[var(--muted)]">{why(r)}</span></span>
                      <span className="shrink-0 text-[11.5px] text-[var(--muted)]">{ago(r.created_at)}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] font-medium" style={{ color: k.tone }}>{r.place_kind && r.place_kind !== "project" ? `${r.place_kind === "lead" ? "Lead" : "Client"}: ` : ""}{r.task_title ? `${r.task_title} · ` : ""}{r.project_name}</span>
                    <span className="mt-0.5 line-clamp-2 text-[12.5px] text-[var(--muted)]">{plainText(r.body)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="min-h-0 min-w-0">{open ? <Thread key={keyOf(open)} item={open} onChanged={refresh} onUnread={() => mark([open.id], false)} /> : (
          <div className="grid h-full place-items-center p-10 text-center text-[13px] text-[var(--muted)]"><span><MailOpen className="mx-auto mb-2 size-8 opacity-40" />Pick a message to read the thread.</span></div>
        )}</div>
      </div>
    </div>
  );
}

/** One conversation: the original comment, its replies with reactions, and a reply box with @mentions. */
function Thread({ item, onChanged, onUnread }: { item: any; onChanged: () => void; onUnread: () => void }) {
  const toast = useToast();
  const { me } = useSession();
  // Written in a note, description or call rather than a comment: there's no thread yet, and a reply starts one.
  const loose = !item.comment_id;
  const root = item.parent_id ?? item.comment_id;
  const q = useQuery({ queryKey: ["inbox", "thread", root], queryFn: () => get<any[]>(`/comments/${root}/thread`), enabled: !loose });
  const people = useMentionable(item.project_id ?? null);
  const names = useMemo(() => (people.data ?? []).map((x) => x.name), [people.data]);
  const all = q.data ?? [];
  const head = loose ? { who: item.who } as any : all.find((c) => c.id === root);
  const replies = all.filter((c) => c.parent_id === root).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const [text, setText] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const reload = () => { if (!loose) q.refetch(); onChanged(); };
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const base = item.project_id ? `/projects/${item.project_id}` : item.client_id ? `/clients/${item.client_id}` : `/leads/${item.lead_id}`;
    const back = item.who_id && item.who_id !== me!.user.id && !text.toLowerCase().includes(`@${String(item.who).toLowerCase()}`) ? `@${item.who} ` : "";
    const body = loose ? `> ${plainText(item.body).slice(0, 200)}\n\n${back}${text}` : text;
    try { await post(`${base}/comments`, { body, ...(loose ? { taskId: item.task_id } : { parentId: root }), mentionIds: loose && item.who_id ? [...ids, item.who_id] : ids }); setText(""); setIds([]); toast(loose ? `Reply posted as a comment on the ${item.task_id ? "task" : item.place_kind}` : "Reply posted"); reload(); }
    catch (e: any) { toast(e?.message ?? "Couldn't send", "err"); } finally { setBusy(false); }
  };
  const Msg = ({ c, big }: { c: any; big?: boolean }) => (
    <div className="group/item relative flex gap-3 rounded-lg">
      <Avatar id={c.created_by ?? c.id} name={c.who ?? "?"} hasPhoto={c.has_photo} size={big ? 32 : 26} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2"><b className="text-[13px]">{c.who}</b><span className="text-[11.5px] text-[var(--muted)]">{new Date(c.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span></div>
        <RichText className="mt-0.5 text-[13.5px]" text={c.body} mentions={names} />
        <Reactions commentId={c.id} list={c.reactions ?? []} onChange={reload} />
      </div>
    </div>
  );
  return (
    <div className="flex h-full flex-col lg:max-h-[calc(100vh-13rem)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-5 py-3">
        <div className="min-w-0">
          <span className="text-[11px] font-bold uppercase tracking-[.05em] text-[var(--muted)]">{item.place_kind ?? "project"}</span>
          <Link to={item.place_link ?? `/projects/${item.project_id}`} className="block truncate text-[14px] font-bold hover:underline">{item.project_name}</Link>
          {item.task_title && <span className="flex items-center gap-1 text-[12px] text-[var(--muted)]"><ListTodo className="size-3" />{item.task_title}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={onUnread}><Circle />Mark unread</Button>
          <Link to={item.place_link ?? `/projects/${item.project_id}`} className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-[var(--brand)] hover:bg-[var(--bg)] dark:text-white">Open {item.place_kind ?? "project"}</Link>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-thin">
        {loose ? (
          <div className="flex gap-3">
            <Avatar id={item.who_id ?? item.id} name={item.who ?? "?"} hasPhoto={item.who_photo} size={32} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2"><b className="text-[13px]">{item.who}</b><span className="text-[12.5px] text-[var(--muted)]">{why(item)}</span><span className="text-[11.5px] text-[var(--muted)]">{new Date(item.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span></div>
              <TaggedText className="mt-1.5 rounded-lg bg-[var(--bg)] px-3 py-2 text-[13.5px]" text={item.body} projectId={item.project_id} />
            </div>
          </div>
        ) : q.isLoading ? <Spinner /> : !head ? <p className="text-[13px] text-[var(--muted)]">This comment was deleted.</p> : (
          <div className="grid gap-4">
            <Msg c={head} big />
            {replies.length > 0 && (
              <div className="ml-4 grid gap-3 border-l-2 border-[var(--line)] pl-4">
                <span className="flex items-center gap-1 text-[11.5px] font-bold uppercase tracking-[.05em] text-[var(--muted)]"><CornerDownRight className="size-3" />{replies.length} {replies.length === 1 ? "reply" : "replies"}</span>
                {replies.map((r) => <div key={r.id} className={cx("rounded-lg", r.id === item.comment_id && "-mx-2 bg-[var(--brand-soft)]/60 px-2 py-1.5")}><Msg c={r} /></div>)}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="border-t border-[var(--line)] p-3">
        <div className="rounded-xl border border-[var(--line)] px-3 py-2 focus-within:border-[var(--brand)]/50">
          <MentionBox projectId={item.project_id ?? null} value={text} onChange={setText} onMention={(id) => setIds((x) => [...x, id])} onSubmit={send} placeholder={`Reply to ${head?.who ?? "the thread"}. Type @ to mention someone`} className="min-h-12" />
          <div className="mt-1 flex items-center justify-between"><span className="text-[11.5px] text-[var(--muted)]">Ctrl+Enter to send</span><Button size="sm" busy={busy} disabled={!text.trim()} onClick={send}><Send />Reply</Button></div>
        </div>
      </div>
    </div>
  );
}
