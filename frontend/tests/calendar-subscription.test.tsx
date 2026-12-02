import { t } from "../src/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { getCalendarSubscription, rotateCalendarSubscription } from "../src/api/calendarSubscription";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ToastProvider } from "../src/components/feedback/Toast";
import { CalendarSubscriptionDialog } from "../src/features/calendar/CalendarSubscriptionDialog";
import { queryKeys } from "../src/lib/queryKeys";

vi.mock("../src/api/calendarSubscription");

const oldAddress = "https://plot.example/calendar/old.ics";
const newAddress = "https://plot.example/calendar/new.ics";

test("구독 주소를 다시 읽는 중 주소 바꾸기 → 늦게 온 옛 응답이 새 주소를 덮지 않음", async () => {
  let answerOld!: (subscription: { url: string }) => void;
  vi.mocked(getCalendarSubscription)
    .mockRejectedValueOnce(new Error("구독 서버 응답 없음"))
    .mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve; }));
  vi.mocked(rotateCalendarSubscription).mockResolvedValue({ url: newAddress });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(queryKeys.releaseEvents.subscription, { url: oldAddress });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <DialogPresence><CalendarSubscriptionDialog end="2026-12-31" onClose={() => {}} start="2026-12-01" /></DialogPresence>
      </ToastProvider>
    </QueryClientProvider>
  );
  // The address kept from before stays beside the failed read, and the retry reads it again.
  await userEvent.click(await screen.findByRole("button", { name: t("app.retry") }));

  await userEvent.click(screen.getByRole("button", { name: t("calendar.subscription.rotate") }));
  const question = await screen.findByRole("alertdialog");
  await userEvent.click(within(question).getByRole("button", { name: t("calendar.subscription.rotate") }));
  expect(await screen.findByDisplayValue(newAddress)).toBeInTheDocument();

  await act(async () => {
    answerOld({ url: oldAddress });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(screen.queryByDisplayValue(newAddress) !== null).toBe(true);
  expect(screen.queryByDisplayValue(oldAddress) === null).toBe(true);
});
