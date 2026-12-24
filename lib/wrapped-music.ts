// The music under the Wrapped story. It's written here as notes and turned into sound by the browser, so there's no
// song to license and no file to download. Eight bars in C, on the "royal road" chords (IV–V–iii–vi) half of all anime
// openings are built on. Four bars last exactly as long as one card (wstory-clock, 7 s), so the music turns with them.

import { perfTier } from "./device";

export type Part = "keys" | "beat" | "lead";
const PARTS: Part[] = ["keys", "beat", "lead"];
/** How much of each part goes into the echo. */
const ECHO: Record<Part, number> = { keys: 0.28, beat: 0.08, lead: 0.4 };

const VOLUME = 0.9;
const RATE = 44_100;
const EIGHTH = 7 / 32;
const BAR = 8 * EIGHTH;
/** How long a bar's last notes ring on into the next one (seconds). */
const RING = 1.25;

/** Per bar: the bass note, then the chord (MIDI numbers). */
const BARS: [bass: number, ...chord: number[]][] = [
  [41, 53, 57, 60, 64], // Fmaj7
  [43, 55, 59, 62, 64], // G6
  [40, 52, 55, 59, 62], // Em7
  [45, 57, 60, 64, 67], // Am7
  [38, 53, 57, 60, 62], // Dm7
  [43, 53, 55, 59, 62], // G7
  [36, 52, 55, 59, 64], // Cmaj7
  [40, 52, 58, 60, 67], // C7, which leads back to the F
];
/** The tune, one row per bar, one number per eighth (0: let the last one ring). */
const TUNE = [
  [76, 0, 0, 74, 72, 0, 74, 0],
  [76, 0, 0, 74, 0, 0, 67, 0],
  [74, 0, 0, 71, 0, 0, 67, 0],
  [72, 0, 0, 0, 0, 76, 79, 0],
  [81, 0, 0, 79, 77, 0, 76, 0],
  [74, 0, 0, 76, 74, 0, 71, 0],
  [72, 0, 0, 0, 76, 0, 79, 0],
  [79, 0, 0, 76, 0, 0, 0, 0],
];

/** One note: a sine bent by a second one, whose bend fades as the note does (bright when struck, soft after, like an electric piano). */
function note(ctx: BaseAudioContext, to: AudioNode, midi: number, at: number, length: number, volume: number, ratio: number, bend: number) {
  const pitch = 440 * 2 ** ((midi - 69) / 12);
  const tone = ctx.createOscillator();
  const bender = ctx.createOscillator();
  const depth = ctx.createGain();
  const loud = ctx.createGain();
  tone.frequency.value = pitch;
  bender.frequency.value = pitch * ratio;
  depth.gain.setValueAtTime(pitch * ratio * bend, at);
  depth.gain.exponentialRampToValueAtTime(1, at + length * 0.6);
  loud.gain.setValueAtTime(0, at);
  loud.gain.linearRampToValueAtTime(volume, at + 0.008);
  loud.gain.exponentialRampToValueAtTime(0.0001, at + length);
  bender.connect(depth);
  depth.connect(tone.frequency);
  tone.connect(loud);
  loud.connect(to);
  for (const o of [tone, bender]) {
    o.start(at);
    o.stop(at + length);
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Two seconds of noise: the hats and claps, and (dying away, in stereo) the echo of the room. */
function noise(fade: number, channels: number, rate = RATE) {
  const buffer = new AudioBuffer({ numberOfChannels: channels, length: rate * 2, sampleRate: rate });
  for (let channel = 0; channel < channels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** fade;
  }
  return buffer;
}

function hit(ctx: BaseAudioContext, to: AudioNode, sound: AudioBuffer, at: number, length: number, volume: number, type: BiquadFilterType, tone: number) {
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const loud = ctx.createGain();
  source.buffer = sound;
  filter.type = type;
  filter.frequency.value = tone;
  loud.gain.setValueAtTime(volume, at);
  loud.gain.exponentialRampToValueAtTime(0.0001, at + length);
  source.connect(filter);
  filter.connect(loud);
  loud.connect(to);
  source.start(at, (at * 0.37) % 1.5, length);
}

function kick(ctx: BaseAudioContext, to: AudioNode, at: number, volume: number) {
  const tone = ctx.createOscillator();
  const loud = ctx.createGain();
  tone.frequency.setValueAtTime(130, at);
  tone.frequency.exponentialRampToValueAtTime(46, at + 0.11);
  loud.gain.setValueAtTime(volume, at);
  loud.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
  tone.connect(loud);
  loud.connect(to);
  tone.start(at);
  tone.stop(at + 0.33);
}

/** One bar of one part, with its ring. */
function recordBar(part: Part, i: number, hiss: AudioBuffer): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(1, (BAR + RING) * RATE, RATE);
  const out = ctx.destination;
  const [bass, ...chord] = BARS[i];
  const at = (eighth: number) => eighth * EIGHTH;
  if (part === "keys") {
    for (const n of chord) {
      note(ctx, out, n, at(0), 1.9, 0.1, 1, 1.1);
      note(ctx, out, n, at(5), 0.8, 0.055, 1, 0.9);
    }
    // A quiet broken chord on top, an octave up.
    [0, 2, 3, 2, 1, 2, 3, 2].forEach((c, e) => note(ctx, out, chord[c] + 12, at(e), 0.5, e % 4 ? 0.032 : 0.044, 2, 1.4));
  } else if (part === "beat") {
    kick(ctx, out, at(0), 0.5);
    kick(ctx, out, at(i % 2 ? 5.5 : 5), 0.34);
    hit(ctx, out, hiss, at(4), 0.2, 0.5, "bandpass", 1900);
    for (let e = 0; e < 8; e++) hit(ctx, out, hiss, at(e), e % 2 ? 0.09 : 0.045, e % 2 ? 0.08 : 0.12, "highpass", 8200);
    note(ctx, out, bass, at(0), 0.62, 0.3, 1, 1.3);
    note(ctx, out, bass, at(3), 0.32, 0.22, 1, 1.3);
    note(ctx, out, bass + 12, at(5), 0.3, 0.16, 1, 1.1);
    note(ctx, out, bass + 7, at(7), 0.22, 0.14, 1, 1.1);
  } else TUNE[i].forEach((n, e) => n && note(ctx, out, n, at(e), 1.3, 0.13, 3, 0.7));
  return ctx.startRendering();
}

/** A whole part as a loop: every bar laid in its place, the ring of the last one over the start of the first. */
async function record(part: Part, hiss: AudioBuffer): Promise<AudioBuffer> {
  const step = BAR * RATE;
  const loop = new AudioBuffer({ numberOfChannels: 1, length: step * BARS.length, sampleRate: RATE });
  const data = loop.getChannelData(0);
  for (let i = 0; i < BARS.length; i++) {
    const from = (await recordBar(part, i, hiss)).getChannelData(0);
    // A plain loop: this is a hundred thousand additions a bar, and the page waits for them.
    for (let k = 0, to = i * step; k < from.length; k++) {
      data[to] += from[k];
      if (++to === data.length) to = 0;
    }
  }
  return loop;
}

/** Recorded once per visit, then played from memory. */
let recorded: Promise<AudioBuffer>[] | null = null;

/** The parts one after the other, bar by bar, once the first card is up: all 24 bars at once froze phones just as people started tapping. */
function recordAll() {
  const hiss = pause(500).then(() => noise(0, 1));
  let before: Promise<unknown> = hiss;
  return PARTS.map((part) => {
    const mine = before.then(async () => record(part, await hiss));
    before = mine;
    return mine;
  });
}

/** Starts the music, silent until told which parts to play. */
export function playMusic() {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = VOLUME;
  master.connect(ctx.destination);
  const room = ctx.createConvolver();
  // The echo is worked out the whole time the music plays: weak phones do without. It has to match the device's own rate (often 48,000).
  if (perfTier() !== "low")
    void pause(300).then(() => {
      if (ctx.state === "closed") return;
      room.buffer = noise(4, 2, ctx.sampleRate);
      room.connect(master);
    });
  const volumes = PARTS.map((part) => {
    const volume = ctx.createGain();
    const send = ctx.createGain();
    volume.gain.value = 0;
    send.gain.value = ECHO[part];
    volume.connect(master);
    volume.connect(send);
    send.connect(room);
    return volume;
  });
  const ease = (g: AudioParam, to: number, seconds: number) => g.setTargetAtTime(to, ctx.currentTime, seconds);

  recorded ??= recordAll();
  // Each part comes in when it's ready (the keys, which open the story, first), in time with the ones already playing.
  let began: number | null = null;
  recorded.forEach((part, i) =>
    part
      .then((buffer) => {
        if (ctx.state === "closed") return;
        const at = ctx.currentTime + 0.05;
        began ??= at;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(volumes[i]);
        source.start(at, (at - began) % buffer.duration);
      })
      .catch(() => (recorded = null)), // no music, but the story goes on
  );

  // Browsers only let sound start from a tap; iPhones also stop it when the screen locks. Any tap (or coming back) wakes it.
  const wake = () => {
    if (document.hidden) void ctx.suspend();
    else if (ctx.state !== "running") void ctx.resume().catch(() => {});
  };
  wake();
  document.addEventListener("pointerup", wake);
  document.addEventListener("visibilitychange", wake);

  return {
    parts: (on: Part[]) => PARTS.forEach((p, i) => ease(volumes[i].gain, on.includes(p) ? 1 : 0, 0.25)),
    hush: (on: boolean) => ease(master.gain, on ? 0 : VOLUME, 0.08),
    stop() {
      document.removeEventListener("pointerup", wake);
      document.removeEventListener("visibilitychange", wake);
      ease(master.gain, 0, 0.1);
      setTimeout(() => void ctx.close().catch(() => {}), 500);
    },
  };
}
