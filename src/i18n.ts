// The two string tables of the prototype.

export type Lang = "zh" | "en";

export interface Strings {
  title: string;
  heading: string;
  count: string;
  play: string;
  stop: string;
  density: (c: number) => string;
  densityAria: (c: number) => string;
  hint: string;
  loading: string;
  announce: (c: number) => string;
  zoomOut: string;
  zoomIn: string;
  size: string;
  demo: string;
  dock: string;
  viewport: string;
  help: string;
  datePicker: string;
  previousDay: string;
  nextDay: string;
  done: string;
  jumpTo: (date: string) => string;
  viewer: string;
  back: string;
  photoOf: (n: number, total: number) => string;
  imageFailed: string;
  empty: string;
}

export const zh: Strings = {
  title: "照片 · 捏合缩放网格",
  heading: "照片",
  count: "864 张照片",
  play: "演示",
  stop: "停止",
  density: (c: number) => "每行 " + c + " 张",
  densityAria: (c: number) => "每行" + c + "张照片",
  hint: "双指捏合，照片跟着手指变大、变小",
  loading: "正在准备照片",
  announce: (c: number) => "现在每行显示" + c + "张照片",
  zoomOut: "缩小照片，显示更多列",
  zoomIn: "放大照片，显示更少列",
  size: "照片大小",
  demo: "播放照片网格缩放演示",
  dock: "调整照片网格密度",
  viewport: "照片网格。双指捏合缩放，单指拖动浏览。",
  help: "双指捏合，或 Ctrl + 滚轮缩放 · 拖动照片可上下浏览 · 点「演示」看完整变化",
  datePicker: "选择日期",
  previousDay: "前一天",
  nextDay: "后一天",
  done: "完成",
  jumpTo: (date: string) => "已跳转到 " + date,
  viewer: "照片详情",
  back: "返回照片墙",
  photoOf: (n: number, total: number) => "第 " + n + " 张，共 " + total + " 张",
  imageFailed: "这张照片加载失败",
  empty: "没有照片",
};

export const en: Strings = {
  title: "Photos · Pinch-to-zoom grid",
  heading: "Photos",
  count: "864 photos",
  play: "Demo",
  stop: "Stop",
  density: (c: number) => c + " per row",
  densityAria: (c: number) => c + " photos per row",
  hint: "Pinch to bring your photos closer",
  loading: "Preparing your photos",
  announce: (c: number) => "Now showing " + c + " photos per row",
  zoomOut: "Smaller photos, more columns",
  zoomIn: "Larger photos, fewer columns",
  size: "Photo size",
  demo: "Play photo grid zoom demonstration",
  dock: "Adjust photo grid density",
  viewport: "Photo grid. Pinch to zoom, drag to scroll.",
  help: "Pinch, or Ctrl + scroll to zoom · Drag to browse · Click Demo to see the transition",
  datePicker: "Choose a date",
  previousDay: "Previous day",
  nextDay: "Next day",
  done: "Done",
  jumpTo: (date: string) => "Jumped to " + date,
  viewer: "Photo details",
  back: "Back to the wall",
  photoOf: (n: number, total: number) => "Photo " + n + " of " + total,
  imageFailed: "This photo could not be loaded",
  empty: "No photos",
};

export function strings(lang: Lang): Strings {
  return lang === "zh" ? zh : en;
}
