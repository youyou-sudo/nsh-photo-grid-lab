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

test("the date pill opens the date navigator", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("label:选择日期");
  await app.press("label:选择日期");
  await app.waitFor("text:前一天");
  expect(app.texts()).toContain("后一天");
  expect(app.texts()).toContain("完成");

  // The panel walks the wall a day at a time and closes again.
  await app.press("label:后一天");
  await app.waitFor("text:2026年9月27日");
  // Both the pill and the panel followed the jump: the old date is gone.
  expect(app.texts()).not.toContain("2026年9月26日");
  await app.press("label:完成");
  expect(app.texts()).not.toContain("完成");
});
