// Canvas: galeria, leitor e comparação (uma tela só, `canvas[/<id>]`), mais o documento encaixado.
import { PreviewHost } from "../../components/ObjectPreview";
import { href, returnToOrigin, useUrlParam } from "../../router";
import { CanvasGallery } from "./CanvasGallery";
import { CanvasReaderView } from "./CanvasReader";
import { CompareInvalid, CompareView } from "./Diff";

export { CanvasDocument } from "./Embedded";

export function CanvasScreen({ project, id }: { project: string; id?: string }) {
  const [compare] = useUrlParam("comparar");
  if (compare) {
    const [a, b] = compare.split(",");
    const back = () => returnToOrigin(project, href(project, "canvas", id));
    return (
      <div className="pagina canvas-pagina">
        {a && b ? <CompareView key={compare} project={project} a={a} b={b} back={back} /> : <CompareInvalid />}
      </div>
    );
  }
  // visualizador/selecao: as menções a nós do leitor abrem a prévia do objeto no lugar
  return id ? (
    <PreviewHost project={project}>
      <CanvasReaderView key={id} project={project} id={id} />
    </PreviewHost>
  ) : (
    <CanvasGallery project={project} />
  );
}

