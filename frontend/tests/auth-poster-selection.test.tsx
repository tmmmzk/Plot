import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";

import { AuthPosterSelectionPile } from "../src/features/settings/admin/AuthPosterSettings";
import type { AuthPoster } from "../src/types/auth";

const poster = (id: number): AuthPoster => ({ tmdb_id: id, media_type: "movie", title: `영화 ${id}`, year: null, poster_path: "", image_url: "" });

function Pile() {
  const [posters, setPosters] = useState([1, 2, 3].map(poster));
  return <AuthPosterSelectionPile onRemove={(removed) => setPosters((items) => items.filter((item) => item !== removed))} posters={posters} />;
}
const removeButton = (id: number) => screen.getByRole("button", { name: `영화 ${id} (영화) 선택 해제` });

test("포스터 빼기 → 다음, 없으면 앞, 다 빼면 목록에 포커스", async () => {
  render(<Pile />);
  await userEvent.click(removeButton(2));
  expect(removeButton(3)).toHaveFocus();
  await userEvent.click(removeButton(3));
  expect(removeButton(1)).toHaveFocus();
  await userEvent.click(removeButton(1));
  expect(screen.getByRole("list")).toHaveFocus();
});
