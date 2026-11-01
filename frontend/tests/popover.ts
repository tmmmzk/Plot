import { act, screen } from "@testing-library/react";

/** A popover's panel once it has opened. Finding it is not enough: the panel shows first, and takes focus and starts
 * listening for presses in the effects that run after. */
export async function findOpenPopover(name?: string) {
  const panel = await screen.findByRole("dialog", name ? { name } : {});
  await act(async () => {});
  return panel;
}
