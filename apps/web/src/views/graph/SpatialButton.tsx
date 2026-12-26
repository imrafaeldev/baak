// Botão 3D do mapa: abre o recorte atual como um espaço para percorrer (space/Dialog.tsx, carregado só quando pedido).
import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import { T } from "../../i18n";
import { useGraph } from "./context";
import { spaceData, type SpaceData } from "./space/data";

const SpaceDialog = lazy(() => import("./space/Dialog"));

export function SpatialButton() {
  const { engine, idx, view, whole, state } = useGraph();
  const [data, setData] = useState<SpaceData>();
  // o celular mostra uma parte por vez no mapa; no espaço cabe a visão inteira
  const source = whole ?? view;
  const open = () => {
    if (!engine) return;
    setData(
      spaceData(
        idx,
        source,
        (id) => engine.colorToken(idx, state, id),
        (id) => engine.position(id),
      ),
    );
  };
  return (
    <>
      <button type="button" className="abrir-3d" disabled={!engine || !source.vis.visible.size} aria-haspopup="dialog" title={T.graph.spatial.title} onClick={open}>
        3D
      </button>
      {data &&
        createPortal(
          <Suspense>
            <SpaceDialog data={data} close={() => setData(undefined)} />
          </Suspense>,
          document.body,
        )}
    </>
  );
}
