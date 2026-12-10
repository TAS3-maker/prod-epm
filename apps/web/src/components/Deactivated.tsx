import { useQuery } from "@tanstack/react-query";
import { get } from "../lib/api";
import { fmtDate } from "./ui";

/** Everyone who has been deactivated, by id, with the day they left. */
export function useDeactivated() {
  const q = useQuery({ queryKey: ["users-deactivated"], queryFn: () => get<{ id: string; name: string; since: string | null }[]>("/users/deactivated"), staleTime: 5 * 60_000, retry: false });
  return new Map((q.data ?? []).map((u) => [u.id, u]));
}

/** A small "Deactivated" tag to put next to a person's name in lists and reports. */
export function DeactivatedTag({ id }: { id?: string | null }) {
  const left = useDeactivated().get(id ?? "");
  if (!left) return null;
  return (
    <span title={left.since ? `Deactivated on ${fmtDate(left.since)}. Their hours up to that day still count.` : "Deactivated. Their past hours still count."}
      className="ml-1.5 inline-block shrink-0 rounded-md bg-[#f6e3dc] px-1.5 py-px align-middle text-[11px] font-semibold text-[#a03c17] dark:bg-[#a03c17]/30 dark:text-[#f2b9a3]">
      Deactivated
    </span>
  );
}
