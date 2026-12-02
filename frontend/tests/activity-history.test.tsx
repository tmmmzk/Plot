import { t } from "../src/i18n";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { deleteTrackingEvent } from "../src/api/library";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ToastProvider } from "../src/components/feedback/Toast";
import { activityEventText } from "../src/features/tracking/activityText";
import { ActivityHistoryDialog } from "../src/features/tracking/TrackingActivityDialogs";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";
import type { TrackingEvent } from "../src/types/library";
import { mediaItem } from "./factories";

vi.mock("../src/api/library", async (original) => ({ ...await original<typeof import("../src/api/library")>(), deleteTrackingEvent: vi.fn() }));

// A film finished once, with a note added the day before.
const work = mediaItem({ id: 7, title: "등대지기의 밤" });
const record = { id: 31, playthrough: 1, season_number: null, season: null };
const finished: TrackingEvent = { id: 1, kind: "completed", change: null, occurred_at: "2026-10-05T12:00:00Z", record };
const noted: TrackingEvent = { id: 2, kind: "notes_changed", change: { before: false, after: true }, occurred_at: "2026-10-04T12:00:00Z", record };

// The work screen's read of the history, as it hands it to the dialog.
function History({ read }: { read: () => Promise<TrackingEvent[]> }) {
  const events = useQuery({ queryKey: queryKeys.library.events(work.id), queryFn: read });
  return <ActivityHistoryDialog
    error={events.error?.message} events={events.data ?? []} item={work} loading={events.isLoading} onClose={() => {}}
    onRetry={() => void events.refetch()} preferences={defaultPreferences} retrying={events.isFetching}
  />;
}

test("기록을 다시 읽는 중 삭제 → 늦게 온 옛 응답이 지운 기록을 되살리지 않음", async () => {
  let answerOld!: (events: TrackingEvent[]) => void;
  const read = vi.fn<() => Promise<TrackingEvent[]>>()
    .mockRejectedValueOnce(new Error("기록 서버 응답 없음"))
    .mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve; }))
    .mockResolvedValueOnce([noted]);
  vi.mocked(deleteTrackingEvent).mockResolvedValue({ ok: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(queryKeys.library.events(work.id), [finished, noted]);
  render(<QueryClientProvider client={client}><ToastProvider><DialogPresence><History read={read} /></DialogPresence></ToastProvider></QueryClientProvider>);
  // The history kept from before stays beside the failed read, and the retry reads it again.
  await userEvent.click(await screen.findByRole("button", { name: t("app.retry") }));

  const finishedText = activityEventText(t, finished, work);
  await userEvent.click(screen.getByRole("button", { name: t("tracking.activity.deleteLabel", { activity: finishedText }) }));
  const question = await screen.findByRole("alertdialog");
  await userEvent.click(within(question).getByRole("button", { name: t("tracking.activity.delete") }));
  await waitFor(() => expect(screen.queryByText(finishedText) === null).toBe(true));

  await act(async () => {
    answerOld([finished, noted]);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(screen.queryByText(finishedText) === null).toBe(true);
  expect(screen.queryByText(activityEventText(t, noted, work)) !== null).toBe(true);
});
