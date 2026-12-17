// Types of the site's browser code (static/js/*.js), checked by `npm run typecheck`
// (tsc --checkJs, tsconfig.json). The data shapes mirror what scripts/catalog.py and
// scripts/i18n.py derive (sonic-catalog/v1, sonic-search/v2, sonic-i18n/v1).

interface SonicTrack {
  source: string;
  path: string;
  title: string;
  artist: string;
  track: string;
  inferred: string;
  date: string;
  description: string;
  facets: { genre: string[]; sentiment: string[]; mood: string[] };
  youtube: string | null;
  video_gone: boolean;
  thumbnail: string;
  thumbnail_local: boolean;
  words: number;
  extra: Record<string, string>;
  related: { source: string; score: number; shared: string[] }[];
  /** The languages the review is in, the default first (ADR 0006). */
  langs: string[];
  /** Per language besides the default: what its translation says. */
  i18n: Record<string, { title: string; description: string; path: string }>;
  /** The song's versions (extra.versions), only when it has any: the catalogue lists each with
   *  its authored and derived fields, the play index only the playable ones (scripts/catalog.py). */
  versions?: SonicVersion[];
}

/** A version of a song: catalog.json (kind, title, by, ... group, watch, seconds, gone, this_page)
 *  or play.json (youtube, track, artist). */
interface SonicVersion {
  youtube?: string;
  kind?: string;
  title?: string;
  by?: string;
  track?: string;
  artist?: string;
  url?: string;
  format?: string;
  duration?: string;
  date?: string;
  rights?: string;
  note?: string;
  review?: string;
  group?: 'artist' | 'others';
  watch?: string;
  seconds?: number;
  gone?: boolean;
  this_page?: boolean;
}

/** How the explorer reads a word: catalog.json `search` for one language (scripts/catalog.py). */
interface SonicSearchRules {
  /** Letters NFKD does not decompose, to what they fold. */
  fold: Record<string, string>;
  /** The language's word forms (data/i18n/forms/<lang>.toml). */
  forms: { min_stem: number; suffixes: [string, string][] };
  /** Where a credit is cut into artists (scripts/catalog.py CREDIT_SPLIT), a RegExp source. */
  credit?: string;
}

interface SonicTerm { term: string; slug: string; count: number }

interface SonicCatalog {
  schema: 'sonic-catalog/v1';
  /** The explorer's word reading: the fold table and every language's word forms. */
  search: { fold: Record<string, string>; forms: Record<string, SonicSearchRules['forms']> };
  stats: Record<string, number | string>;
  outline: { name: string; share: number; position: number; subsections: string[] }[];
  facets: { genre: SonicTerm[]; sentiment: SonicTerm[]; mood: SonicTerm[] };
  pairs: { genre: string; sentiment: string; count: number }[];
  months: { month: string; count: number }[];
  artists: SonicTerm[];
  lookup: Record<string, number>;
  tracks: SonicTrack[];
  languages: string[];
  /** Per language besides the default, per facet: the terms it has a page for. */
  lang_terms: Record<string, Record<string, string[]>>;
  /** The landing's first listen (scripts/catalog.py first_listen): the track, the rule that
   *  chose it ('on-repeat', else 'newest'), what made it ready and the inputs the rule read. */
  first_listen: {
    source: string;
    rule: 'on-repeat' | 'newest';
    ready: string[];
    languages: string[];
    inputs: Record<string, unknown>;
  } | null;
}

interface SonicApi {
  base: string;
  module(name: string, mount: () => (() => void) | null | undefined | void): void;
  unmountAll(): void;
  mountAll(): void;
  catalog(): Promise<SonicCatalog>;
  /** static/data/play.json: the catalogue's tracks projected onto what the player reads. */
  playIndex(): Promise<{ tracks: SonicTrack[] }>;
  emit(name: string, detail?: unknown): void;
  on(name: string, fn: (event: Event) => void): () => void;
  script(src: string): Promise<unknown>;
  t(key: string, vars?: Record<string, string | number>): string;
  locale(): string;
  term(kind: string, term: string): string;
  localPath(path: string): string;
  trackPath(t: { path?: string; i18n?: Record<string, { path: string }> }): string;
  termPath(kind: string, slug: string, term: string, catalog: SonicCatalog): string;
}

/** One frame's analysis of the sound (static/js/visualizer.js), read by every mode. */
interface SonicVizAnalysis {
  /** 48 log-spaced bands, 40 Hz to 16 kHz, 0..1: the last 40 dB below the loudest band of the last seconds. */
  bands: Float32Array;
  /** 256 samples of the waveform, -1..1. */
  wave: Float32Array;
  /** The left and the right channel's waveforms, 256 points each over the same window (each the
   *  mean of its stretch), gained together, -1..1: an X-Y oscilloscope's two axes. A mono source
   *  reads the same on both; the clock draws a 3:2 Lissajous figure. */
  waveL: Float32Array; waveR: Float32Array;
  level: number; bass: number; mid: number; high: number;
  /** Onset envelopes: 1 on an onset in that range, decaying. */
  kick: number; snare: number; hat: number;
  /** True on the reader's first frame since a kick onset (each reader sees every beat once). */
  beat: boolean;
  /** Spectral flux (novelty) and centroid (brightness), 0..1. */
  flux: number; centroid: number;
  /** Tempo estimate (0 when unknown) and the position in the beat, 0..1. */
  bpm: number; phase: number;
  /** Loudness over the last few seconds, 0..1. */
  energy: number;
  /** Seconds since the page started; the time since this reader last read, in seconds (at most
   *  0.3). The analysis itself steps by the real time passed, up to a second. */
  t: number; dt: number;
  source: SonicAudioSource;
  /** Stereo, over 0.2 s: the balance, -1 (left) .. 1 (right); the width, 0 (mono) .. 1 (out of
   *  phase), the side's share of the power (0.5: one side only, or two unrelated channels).
   *  A mono source and the clock read 0 and 0. */
  balance: number; width: number;
  /** 12 pitch classes (C = 0 .. B = 11) from 80 Hz to 5 kHz, 0..1 with the strongest at 1, over
   *  0.15 s; all 0 in silence and on the clock (it has no pitch). */
  chroma: Float32Array;
  /** The dominant pitch class, 0..11 (kept while nothing pitched is heard). */
  pitch: number;
  /** The key or chord colour of the last second: the best-matching triad's root (0..11), minor
   *  (1) or major (0), and how well it matches, 0..1 (0 on the clock). Changes only after the
   *  new triad has won for 0.8 s. */
  key: number; minor: number; keyStrength: number;
  /** Timbre, over 0.1 s: spectral flatness, 0 (a tone) .. 1 (white noise); the 85% rolloff on
   *  the bands' log axis, 0 (40 Hz) .. 1 (16 kHz); brightness, the power's share above 1.5 kHz,
   *  0..1. The clock reads its own bands (flatness 0). */
  flatness: number; rolloff: number; brightness: number;
  /** Approximate K-weighted loudness over 0.4 s, -54..-6 LUFS as 0..1 (no automatic gain); the
   *  dynamics, the loudest frame of the last 3 s over their mean, 0..20 dB as 0..1. The clock's
   *  loudness is its level, its dynamics 0. */
  loudness: number; dynamics: number;
  /** The position in a 4/4 bar, 0..1 (0 on the downbeat, the beat the kicks accent most); the
   *  downbeat's envelope, 1 on a kick on it, decaying. 3/4 is not told apart. */
  bar: number; downbeat: number;
  /** Structure: the last 3 s against the 6 s before them, 0..1; the sections counted since the
   *  page started (a new one at most every 6 s); 1 when one begins, decaying over 1.5 s. */
  novelty: number; section: number; change: number;
}

/** Where the visualiser's sound comes from (static/js/viz-audio.js). */
type SonicAudioSource = 'tab' | 'system' | 'device' | 'mic' | 'clock' | 'remote';

/** An audio input; a loopback device carries what the computer plays. */
interface SonicAudioDevice { id: string; label: string; loopback: boolean }

/** The signals a mode draws with (static/js/viz-map.js): the grammar shared by every mode. */
interface SonicVizMap {
  /** Each level against its own last 4 s: 1 normal, below 0.7 quiet, above 1.3 loud (0..3). */
  bass: number; mid: number; high: number; level: number; flux: number; energy: number;
  /** The same as deviations scaled by the react control, -1..2 (0 at rest). */
  drive: { bass: number; mid: number; high: number; level: number; flux: number; energy: number };
  /** The palette: base hue (the key on the circle of fifths plus the hue control), its
   *  saturation, the lightness (the timbre's brightness) and the accent (the leading note), 0..1. */
  hue: number; sat: number; light: number; accent: number;
  /** The global brightness, the slow loudness, 0..1: the only thing that brightens the screen. */
  exposure: number;
  /** Texture roughness (noise), halo size (the treble's reach), pan (-0.25..0.25 of the width),
   *  spread (stereo width) and contrast (punchy dynamics), 0..1. */
  rough: number; halo: number; pan: number; spread: number; contrast: number;
  /** Pace (tempo over 120 bpm, 0.6..1.6); after the beat, before it, after the downbeat (0..1);
   *  the latched big event (0..1, decaying). */
  rate: number; pulse: number; pre: number; barPulse: number; punch: number;
  /** The latched snare, a smaller impulse than punch (0..0.65, decaying), and the hats' shimmer,
   *  a short glint on every hat (0..1, decaying), drawn as scattered light, never a flash. */
  snap: number; shimmer: number;
  /** The scene variant of this section and the last (0..1), and the crossfade into it (0..1). */
  variant: number; prevVariant: number; morph: number;
  /** An impulse's share of brightness (the flash governor's depth; 0 under reduced motion), the
   *  motion cap, and whether reduced motion is asked for. */
  flashGain: number; motion: number; reduced: boolean;
  /** The flash governor's output gain, 0.35..1: what a renderer draws is dimmed by it. */
  gain: number;
}

/** One reader of the analysis (static/js/viz-audio.js): when it last read, the kicks it saw. */
interface SonicAudioReader { at: number; beats: number }

/** The flash meter's reading of a picture (static/js/viz-map.js, WCAG 2.3.1): flashes in the last
 *  second, the most of any field window, by the field-mean and the concurrent readings; n the most
 *  transitions of either (swings of 0.1); their peaks since the last reset; the samples read, a
 *  sample's cost in ms, the time of the last (s), the grid, the field window in cells and the
 *  cells a quarter of a field takes. */
interface SonicFlashReading {
  field: number; concurrent: number; n: number; peakField: number; peakConcurrent: number;
  /** Red flashes (WCAG 2.3.1: opposing transitions of (R-G-B)x320 over 20 to or from a saturated
   *  red, R/(R+G+B) >= 0.8) in the last second by the field-mean and concurrent readings, their
   *  peaks, and nRed the most red transitions (n and low are the most of light or of red). */
  redField: number; redConcurrent: number; nRed: number; peakRedField: number;
  peakRedConcurrent: number;
  samples: number; ms: number; at: number; lag: number; since: number; grid: number[];
  window: number[];
  need: number;
  /** Frames an eye drew and could not read (its readback ring full at its cap), and the time
   *  of the last (s): each reads as at the limit. */
  missed: number; missAt: number;
  /** The most transitions of swings of 0.08 in the last second (the wary governor's quiet). */
  low: number;
  /** The transitions a cut decided on the last read will still find in its second on screen
   *  (those read, and those the eye's lag hides at their own pace), of light or red and of red:
   *  the governor cuts the gain at 5. */
  ahead: number; aheadRed: number;
  /** The eye's coverage over the second up to the last read: frames drawn and fed to swing(),
   *  the longest time between two reads and between two frames drawn (s), the ring's slots. */
  cover: { drawn: number; fed: number; gap: number; drawnGap: number; slots: number };
}

interface SonicFlashMeter {
  /** The grid [w, h] a renderer reads for a canvas of that many CSS pixels. */
  layout(cssW: number, cssH: number): number[];
  /** One frame as sRGB-encoded RGBA bytes drawn at t seconds, `cell` pixels a cell side (each
   *  pixel made linear, then box-filtered): from column x0 of an image stride pixels wide (two
   *  frames side by side); by default the grid alone. */
  feed(px: Uint8Array | Uint8ClampedArray, t: number, x0?: number, stride?: number,
    cell?: number): void;
  /** One whole frame of W x H RGBA bytes, read at its own pixels (each made linear). */
  feedImage(px: Uint8Array | Uint8ClampedArray, t: number, W: number, H: number): void;
  reading: SonicFlashReading;
  /** A frame drawn at t (s) that an eye will read; slots its readback ring (0: unchanged). */
  drew(t: number, slots: number): void;
  /** A frame drawn at t that the eye could not read: unseen, at the limit. */
  miss(t: number): void;
  cost(ms: number): void;
  /** A read of the frame drawn at t reached the meter at now (s): the eye's lag, allowed
   *  before it is blind (at most 1 s; frames before the last watch() count for nothing). */
  late(now: number, t: number): void;
  /** The picture is watched afresh from time t. */
  watch(t: number): void;
  /** Forgets the peaks. */
  reset(): void;
  /** Forgets every signal: a new picture is metered afresh. */
  restart(): void;
}

/** The flash meter's eye of one WebGL 2 context (static/js/viz-map.js eye()). */
interface SonicFlashEye {
  /** Feeds the meter every finished read and takes the frame `upload` puts into the source
   *  texture (sw x sh pixels; fb is its framebuffer), shrunk to the grid in linear light. */
  look(meter: SonicFlashMeter, upload: (gl: WebGL2RenderingContext, tex: WebGLTexture,
    fb: WebGLFramebuffer) => void, sw: number, sh: number, flip?: number): boolean;
  /** look() on the context's own drawing buffer, blitted 1:1 at its actual size. */
  drawn(meter: SonicFlashMeter): boolean;
  /** Frees its textures, buffers and program. */
  drop(): void;
}

interface SonicVizMapper {
  frame(a: SonicVizAnalysis, p: Record<string, number>): SonicVizMap;
  map: SonicVizMap;
  /** The analysis as the modes see it (tamed while the flash governor holds the picture). */
  picture(a: SonicVizAnalysis): SonicVizAnalysis;
  meter: SonicFlashMeter;
  /** The flash governor's depth of the music's fast swing, 0..1 (1 ungoverned). */
  depth(): number;
  /** Whether the meter is blind (no read for longer than its eye's lag allows). */
  blind(): boolean;
  /** Whether the governor is wary of an unseen spell alone (part of the blind cut). */
  waryBlind(): boolean;
  /** A new picture: the meter and the governor start afresh. */
  restart(): void;
}

/** A mode's own state, fresh at every mode change and resize. */
interface SonicVizScratch {
  /** The frame's shared signals (static/js/viz-map.js). */
  m: SonicVizMap;
  /** Seconds since the mode started (slowed under reduced motion). */
  t: number;
  /** Every parameter of data/visualizer.json at its current value. */
  params: Record<string, number>;
  [key: string]: any;
}

/** The reader's own video as the blend pass reads it each frame (static/js/viz-video.js layer(),
 *  scratch.video of the full screen's picture; data/visualizer.json "video"). */
interface SonicVizVideoLayer {
  /** The playing video element (muted, never in the page). */
  el: HTMLVideoElement;
  /** The blend's op: add, screen, multiply, difference, luma, mix (SonicVizGL.ops()). */
  op: string;
  /** The reader's amount and how far the music swings it, 0..1. */
  amount: number; music: number;
  /** The amount's fastest change per second, and under reduced motion. */
  slew: number; calm: number;
  /** The video's black level, crushed to no light; the luma key's thresholds. */
  floor: number; key: [number, number];
  /** Told the amount the blend pass drew each frame (a new source waits until it is 0). */
  drawn?: (amount: number) => void;
}
/** The video's state a projector's controller sends its output (the output opens its own input). */
interface SonicVizVideoState {
  kind: '' | 'file' | 'camera' | 'capture';
  /** The clips' blob: URLs (this origin's; alive while the controller's page is). */
  files: string[];
  /** The camera's id (this document's own) and its name, which a projector's output opens. */
  device: string; label: string;
  blend: string; amount: number; music: number;
}

/** A WebGL mode as a family file defines it (SonicVizGL.define). */
interface SonicVizGLModeSpec {
  /** [the offset of its hue on the wheel, in turns, [harmony a, harmony b]] */
  palette: [number, number[]];
  /** Uniforms of its shaders mapped to parameters ({uSpin: 'speed'}); an own parameter's u<Name> is inferred. */
  uniforms?: Record<string, string>;
  /** Starts at a lower resolution (a heavy fragment shader). */
  heavy?: boolean;
  build(ctx: SonicVizGLContext): SonicVizGLMode;
}
/** One mode's drawing: a frame, a resize of its own targets, its disposal. */
interface SonicVizGLMode {
  frame(a: SonicVizAnalysis, s: SonicVizScratch): void;
  resize(w: number, h: number): void;
  dispose(): void;
}
/** The renderer's context a mode builds in: the shared uniforms, the quad, the buffer's size. */
interface SonicVizGLContext {
  renderer: any;
  U: Record<string, { value: any }>;
  quad: any;
  ortho: any;
  w: number;
  h: number;
  half: boolean;
  small: boolean;
  pace: number;
}
interface SonicVizGLPass {
  u: Record<string, { value: any }>;
  render(target?: any): void;
  dispose(): void;
}
interface SonicVizGLKit {
  PRELUDE: string;
  QUAD_VS: string;
  FEED: string[];
  BLOOM: string[];
  COMPOSITE: string[];
  ANALOG: number[];
  COMPL: number[];
  SPLIT: number[];
  TRIAD: number[];
  material(ctx: SonicVizGLContext, frag: string, own?: object, extra?: object): any;
  pass(ctx: SonicVizGLContext, frag: string, own?: object): SonicVizGLPass;
  target(ctx: SonicVizGLContext, w: number, h: number, wrap?: boolean, mips?: boolean): any;
  feedback(warp: string[], composite?: string[]): (ctx: SonicVizGLContext) => SonicVizGLMode;
  shader(frag: string[]): (ctx: SonicVizGLContext) => SonicVizGLMode;
  stage(ctx: SonicVizGLContext, fov: number): {
    scene: any; cam: any; fit(): number; resize(w: number, h: number): void; render(): void; dispose(): void;
  };
  varied(m: SonicVizMap): number;
}

interface SonicVizGLHandle {
  canvas: HTMLCanvasElement;
  /** What the renderer holds on the GPU (three.js renderer.info.memory). */
  memory(): { textures: number; geometries: number; scale: number };
  set(id: string): void;
  frame(a: SonicVizAnalysis, s: SonicVizScratch): void;
  /** Reads the frame on the canvas for the flash meter, before the next is drawn. */
  look(meter: SonicFlashMeter): void;
  resize(): void;
  remove(): void;
}

interface SonicQueueItem { source: string; path: string; i18n: Record<string, { title: string; description: string; path: string }>; artist: string; track: string; youtube: string; thumbnail: string; auto?: boolean }

interface Window {
  Sonic: SonicApi;
  SonicRouter: { go(href: string): void };
  /** The chart layer's shared parts (static/js/charts.js): palettes, tooltip, the constellation option. */
  SonicChartKit: {
    theme(): any;
    tooltip(p: any): any;
    constellation(m: {
      island: any; rows: Array<{ group: string; peer: string; edges: string[] }>; selected: string;
      p: any; reduced: boolean; roam: boolean; label: string; what: (row: any) => string;
    }): any;
  };
  /** The taps on player controls made before static/js/player.js ran, in order (templates/base.html). */
  SonicEarlyTaps: HTMLElement[];
  SonicPlayer: {
    playNow(track: unknown): void;
    playNext(track: unknown): void;
    toggleQueued(track: unknown): void;
    playList(tracks: unknown[], start?: number): void;
    remove(index: number): void;
    move(index: number, by: number): void;
    moveTo(from: number, to: number): void;
    clear(): void;
    shuffle(): void;
    next(): void;
    prev(): void;
    toggle(): void;
    stop(): void;
    jump(index: number): void;
    undo(): void;
    notify(text: string): void;
    queue?(open: boolean): void;
    /** Move a shown toast off the playing video (it measures the video's box). */
    placeToast(): void;
    seek(track: unknown, at: string): void;
    /** The URL of what is playing now (?play=…&t=…, the visualiser's keys kept). */
    link?(): string;
    state(): { queue: SonicQueueItem[]; index: number; time: number; repeat: string; view: string; video: string; autoplay: boolean };
  };
  SonicVizMap: { create(): SonicVizMapper; fifths(pc: number): number;
    eye(gl: WebGL2RenderingContext): SonicFlashEye | null };
  /** The sound the visualiser follows (static/js/viz-audio.js). */
  SonicAudio: {
    analyse(reader?: SonicAudioReader): SonicVizAnalysis;
    reader(): SonicAudioReader;
    features: SonicVizAnalysis;
    source(): SonicAudioSource;
    /** The input heard (a device or the microphone), or null. */
    device(): { id: string; label: string } | null;
    /** Every audio input, loopback devices first (empty until the reader has allowed one). */
    devices(): Promise<SonicAudioDevice[]>;
    isLoopback(label: string): boolean;
    /** Start a remembered loopback device again where the browser already allows it. */
    resume(id: string): Promise<boolean>;
    canShare(): boolean;
    listening(): boolean;
    listen(kind: 'tab' | 'system' | 'device' | 'mic', id?: string): Promise<void>;
    stop(): void;
    /** "Follow the music": a listed loopback input, else the microphone; never a tab (ADR 0009). */
    bestSource(list: SonicAudioDevice[]): { kind: 'device' | 'mic'; id: string };
    onChange(fn: () => void): void;
    /** Draw from another window's analysis (a projector's output window). */
    remote(on: boolean): void;
    isRemote(): boolean;
    /** One frame of the sending window's analysis, structured-cloned. */
    receive(msg: Record<string, unknown>): void;
    snapshot(): ReturnType<Window['SonicVisualizer']['analysis']>;
  };
  /** The reader's own video in the picture, and the opt-in overlay over the player
   *  (static/js/viz-video.js). */
  SonicVizVideo?: {
    /** The frame's video for the blend pass, or null; held: also while a source loads (amount 0). */
    layer(held?: boolean): SonicVizVideoLayer | null;
    /** The input playing ('' for none). */
    kind(): string;
    /** Start an input: files (the picker), a camera (a device id, or the default), a capture. */
    start(kind: 'file' | 'camera' | 'capture', device?: string): Promise<void>;
    stop(): void;
    /** The next clip of the loop list. */
    next(): void;
    blend(id?: string): string;
    amount(v?: number): number;
    music(v?: number): number;
    /** The overlay over the YouTube player: a boolean switches it, as the reader does. */
    overlay(on?: boolean): boolean;
    /** Whether the overlay lies over the player now. */
    overlaid(): boolean;
    state(): SonicVizVideoState;
    /** A controller's state, followed by a projector's output. */
    follow(v: SonicVizVideoState): void;
    /** A gesture in an output window: a capture it follows can be asked for now. */
    gesture(): void;
    onChange(fn: () => void): void;
  };
  /** The projector (static/js/viz-projector.js): an output window or the picture bare. */
  SonicProjector?: {
    project(): void;
    bare(on: boolean): boolean;
    projecting(): boolean;
    stop(): void;
    /** The track that plays (an output window: the controller's), or null. */
    playing(): { artist: string; title: string } | null;
  };
  /** The data family (static/js/viz-data.js): what its marquee set in type last, and how often. */
  SonicVizData?: { marquee(): { lines: string[]; made: number } };
  SonicVisualizer: {
    /** A copy of the full screen's shared signals, or null while it is closed. */
    map(): SonicVizMap | null;
    /** The full screen's flash meter and the governor's depth (null while closed). */
    flashes(reset?: boolean): (SonicFlashReading & { depth: number; blind: boolean;
      waryBlind: boolean }) | null;
    /** The full screen's flash meter (null while closed). */
    meter(): SonicFlashMeter | null;
    /** The full screen's p5 eye canvas (null for a WebGL picture or a CPU read). */
    eye(): HTMLCanvasElement | null;
    /** The full screen's WebGL renderer holdings; null for a p5 picture or while closed. */
    memory(): { textures: number; geometries: number; scale: number } | null;
    modes(): string[];
    open(mode?: string): void;
    close(): void;
    mode(): string | null;
    set(mode: string): void;
    /** The mode that draws (a gl mode's p5 fallback without WebGL 2) and its engine. */
    shown(): string | null;
    engine(): string | null;
    params(): Record<string, number> | null;
    param(name: string, value: number): void;
    /** Cinema (the video fills the screen, the picture around it); a boolean sets it. */
    cinema(on?: boolean): boolean;
    analysis(): {
      level: number; bass: number; mid: number; high: number; kick: number; snare: number; hat: number;
      flux: number; centroid: number; bpm: number; source: string; bands: number[];
      /** How sure the tempo is, 0..1. */
      tempoConf: number;
      /** The last 64 onsets, with the page time (seconds) they were found at. */
      onsets: { name: string; t: number }[];
      balance: number; width: number; chroma: number[]; pitch: number; key: number; minor: number;
      keyStrength: number; flatness: number; rolloff: number; brightness: number; loudness: number;
      /** The loudness in LUFS and the dynamics in dB, unmapped. */
      lufs: number; dynamicsDb: number;
      dynamics: number; bar: number; downbeat: number; phase: number; novelty: number;
      section: number; change: number;
      /** The mean milliseconds a frame's analysis takes, over about 20 frames. */
      cost: number;
      /** The frames analysed and the windows read between them, since the page opened. */
      frames: number; windows: number;
    };
    source(): string;
    listen(kind: 'tab' | 'system' | 'device' | 'mic', id?: string): Promise<void>;
    /** The audio inputs the settings list, loopback devices first. */
    devices(): SonicAudioDevice[];
    stop(): void;
    background(): boolean;
    /** Whether the open picture walks the modes by itself. */
    cycle(on: boolean): void;
    /** The picture's state: the mode, its live controls, the reader's walk and remembered input. */
    state(): { mode: string; params: Record<string, number>; cycle: boolean; device: string;
      overlays: string[]; cue: VizCue | null };
    /** Told whenever the picture's state changes. */
    onState(fn: () => void): void;
    say(text: string, toast: boolean): void;
    notify(): void;
    /** The registry as the page reads it (own parameters joined, the overlays' keys derived). */
    registry(): { conf: any; keys: VizKey[]; sets: VizSet[] };
    keycap(binding: string): string;
    action(name: string, fn: (arg?: any) => void): void;
    act(name: string, arg?: any): void;
    hud(on?: boolean): boolean;
    overlays(list?: string[]): string[];
    selected(name?: string): string;
    resetParam(name: string): void;
    randomise(): void;
    show: {
      start(id: string, from?: number): boolean;
      stop(): void;
      next(): void;
      choose(id: string): void;
      chosen(): string;
      state(): { set: string; index: number; cues: number; busy: boolean; bars: number; length: VizCueLength } | null;
      clock(a: VizCueFrame): VizCueClock;
      advance(c: VizCueClock, len: VizCueLength, a: VizCueFrame): boolean;
    };
    transition(kind: string, mode: string, params: Record<string, number> | null, ms: number): void;
    transitioning(): boolean;
    blending(): { from: string; to: string; amount: number } | null;
    blendSource(kind: string, make: (spec: any) => VizBlendSource): void;
    blend(kind: string, spec: any, ms: number): boolean;
  };
  /** The operator's HUD (static/js/viz-hud.js, loaded when first shown). */
  SonicVizHud?: { show(): void };
  /** The audience's overlays (static/js/viz-overlay.js, loaded when first shown). */
  SonicVizOverlay?: { sync(): void; drawn(): string[]; amp(): number };
  /** The 2D modes (static/js/viz-2d.js): one draw per frame on a p5 instance in HSB mode. */
  SonicViz2D: Record<string, (p: any, a: SonicVizAnalysis, s: SonicVizScratch) => void>;
  /** The WebGL modes (static/js/viz-gl.js) on three.js. */
  SonicVizGL: {
    supported(): boolean;
    modes(): string[];
    mount(el: HTMLElement, opt: { density: number; fps?: number }): SonicVizGLHandle | null;
    /** A mode of a family file (static/js/viz-<pack>.js): its palette, weight and builder. */
    define(id: string, spec: SonicVizGLModeSpec): void;
    /** The ops the video blend pass implements. */
    ops(): string[];
    /** What a family file builds with (the shared GLSL, passes, targets, kinds of picture). */
    kit: SonicVizGLKit;
  };
  echarts: any;
  p5: any;
  THREE: any;
  YT: any;
  FlowbiteInstances: any;
  onYouTubeIframeAPIReady: (() => void) | undefined;
  MediaMetadata: typeof MediaMetadata;
}

/** An entry of the visualiser's key table (data/visualizer.json "keys", the overlays' derived). */
interface VizKey {
  action: string; keys: string[]; when: string; output: boolean; arg?: string;
  bindings: { shift: boolean; key?: string; code?: string }[];
}
/** How long a cue holds (data/visualizer-sets.schema.json). */
interface VizCueLength { bars?: number; seconds?: number; until?: 'section' | 'drop' }
/** A set of cues (data/visualizer-sets.json). */
interface VizSet {
  id: string; loop?: boolean;
  cues: { mode: string; params?: Record<string, number>; length: VizCueLength; transition?: { kind: string; bars?: number } }[];
}
/** The cue a show is on, as a projector's output follows it. */
interface VizCue { set: string; index: number; kind: string; ms: number; n: number }
/** What a cue's clock reads of the analysis. */
interface VizCueFrame { bar: number; section: number; loudness: number; t: number; dt: number }
/** A cue's clock: bars counted, the last bar phase and section seen, its loudness, its start. */
interface VizCueClock { bars: number; lastBar: number; section: number; loud: number; t0: number }
/** One input of a blend: its layer, whether it draws yet, its removal; a picture's sketch handle. */
interface VizBlendSource { el: HTMLElement; ready(): boolean; remove(): void; handle?: any; kind?: string }
