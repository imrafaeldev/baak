import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { T } from "../../../i18n";
import type { SpaceData } from "./data";

const copy = T.graph.spatial.video;

export function VideoExport({ data, light, disabled }: { data: SpaceData; light: boolean; disabled: boolean }) {
  const job = useRef<AbortController>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const running = progress !== null;

  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (disabled) job.current?.abort();
  }, [disabled]);

  async function start() {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setFailed(false);
    setProgress(0);
    try {
      const [{ renderGrowthVideo }, { download }] = await Promise.all([import("./video"), import("../../../canvas/export")]);
      const blob = await renderGrowthVideo(data, light, controller.signal, setProgress);
      if (!controller.signal.aborted) download(blob, copy.file);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      job.current = null;
      setProgress(null);
    }
  }

  return (
    <div className="space-video">
      <button type="button" className="space-redondo" disabled={disabled || running} aria-label={copy.export} title={copy.export} onClick={() => void start()}>
        <Icon name="baixar" />
        MP4
      </button>
      {running && (
        <div className="space-video-status">
          <span role="status">{copy.progress}</span>
          <progress max={100} value={progress} aria-label={copy.progress} />
          <button type="button" onClick={() => job.current?.abort()}>{copy.cancel}</button>
        </div>
      )}
      {failed && <p className="space-video-status" role="alert">{copy.error}</p>}
    </div>
  );
}
