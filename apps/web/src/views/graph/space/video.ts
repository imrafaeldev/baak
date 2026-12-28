import { createH264MP4WorkerEncoder } from "h264-mp4-encoder";
import encoderWorker from "h264-mp4-encoder/worker?url";
import { shortDate } from "../../../i18n";
import { cssToken } from "../../../theme";
import type { SpaceData } from "./data";
import { createScene } from "./scene";

// A cena é composta em 720p, para nomes e linhas manterem a proporção, e desenhada em Full HD.
const WIDTH = 1280;
const HEIGHT = 720;
const DENSITY = 1.5;
const FPS = 60;
const HOLD_SECONDS = 1.5;

/** Reproduz a linha do tempo em uma cena própria, com um passo fixo por quadro do MP4. */
export async function renderGrowthVideo(
  data: SpaceData,
  light: boolean,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<Blob> {
  signal.throwIfAborted();
  const output = document.createElement("canvas");
  output.width = WIDTH * DENSITY;
  output.height = HEIGHT * DENSITY;
  const ctx = output.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D unavailable");
  ctx.scale(DENSITY, DENSITY);
  const background = cssToken("--sup-0");
  const foreground = cssToken("--texto");
  ctx.font = "600 22px system-ui, sans-serif";
  ctx.textBaseline = "middle";

  const encoder = await createH264MP4WorkerEncoder({
    width: output.width,
    height: output.height,
    frameRate: FPS,
    groupOfPictures: FPS,
    kbps: 12000,
    speed: 4,
    workers: 2,
    maxQueuedFrames: 6,
    gpu: false,
    worker: encoderWorker,
  });
  let scene: ReturnType<typeof createScene> | undefined;
  let encoderClosed = false;
  const closeEncoder = () => {
    if (encoderClosed) return;
    encoderClosed = true;
    encoder.delete();
  };
  signal.addEventListener("abort", closeEncoder, { once: true });
  try {
    signal.throwIfAborted();
    let moment = 0;
    const idle = () => {};
    scene = createScene(document.createElement("div"), data, { mobile: false, reduced: false, capture: { width: WIDTH, height: HEIGHT, density: DENSITY } }, {
      node: idle, community: idle, empty: idle, grab: idle, lost: idle,
      time: (t) => { moment = t; },
    });
    scene.recolor(light);
    scene.play(0);
    const dateLabels = data.days.map(({ day }) => day ? shortDate(`${day}T12:00:00`) : "");
    const frames = Math.ceil((scene.growthSeconds + HOLD_SECONDS) * FPS);
    let percent = 0;

    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted();
      scene.captureFrame(i === 0 ? 0 : 1 / FPS, ctx);

      const date = dateLabels[Math.min(dateLabels.length - 1, Math.floor(moment))];
      if (date) {
        ctx.fillStyle = background;
        ctx.beginPath();
        ctx.roundRect(28, HEIGHT - 64, ctx.measureText(date).width + 32, 40, 8);
        ctx.fill();
        ctx.fillStyle = foreground;
        ctx.fillText(date, 44, HEIGHT - 44);
      }
      await encoder.addFrame(output);
      const next = Math.floor(((i + 1) / frames) * 99);
      if (next !== percent) {
        percent = next;
        progress(percent);
      }
    }

    signal.throwIfAborted();
    const bytes = await encoder.finalize();
    signal.throwIfAborted();
    return new Blob([new Uint8Array(bytes)], { type: "video/mp4" });
  } finally {
    signal.removeEventListener("abort", closeEncoder);
    closeEncoder();
    scene?.dispose();
  }
}
