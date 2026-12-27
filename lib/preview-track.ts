import type { PreviewSheets } from "./sources/types";

/** strm.cx turns down the whole video, not just the pictures, when this address is any longer. */
const MAX_LENGTH = 512_000;

const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 23);

/**
 * The timeline pictures as the one thing strm.cx's player takes: a WebVTT list inside a data
 * address. The sheets' addresses must be absolute. A long film keeps every second (third, …)
 * picture, so that its list still fits.
 */
export function previewTrack({ urls, cols, rows, w, h, every }: PreviewSheets, max = MAX_LENGTH): string | undefined {
  const perSheet = cols * rows;
  for (let nth = 1; nth <= 8; nth++) {
    let vtt = "WEBVTT\n";
    for (let i = 0; i < urls.length * perSheet && vtt.length < max; i += nth) {
      const at = i % perSheet;
      const area = [(at % cols) * w, Math.floor(at / cols) * h, w, h].join();
      vtt += `\n${clock(i * every)} --> ${clock((i + nth) * every)}\n${urls[Math.floor(i / perSheet)]}#xywh=${area}\n`;
    }
    const track = `data:text/vtt;base64,${btoa(vtt)}`;
    if (track.length <= max) return track;
  }
}
