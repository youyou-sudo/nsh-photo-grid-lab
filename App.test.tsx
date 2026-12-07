// A smoke test of the photo grid: it renders, and the dock changes the density.

import { expect, open, test } from "nsh/test";

test("shows the photo grid at three per row", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("text:每行 3 张");
  const texts = app.texts();
  expect(texts).toContain("照片");
  expect(texts).toContain("864 张照片");
  expect(texts).toContain("每行 3 张");
});

test("the zoom-out control changes the density label", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("label:缩小照片，显示更多列");
  await app.press("label:缩小照片，显示更多列");
  await app.waitFor("text:每行 5 张");
  expect(app.texts()).toContain("每行 5 张");
});
