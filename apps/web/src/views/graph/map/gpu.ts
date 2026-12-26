// O que a placa de vídeo do aparelho permite. Fica à parte do desenho para quem só precisa da resposta (o limite de nós
// do recorte) não carregar o Sigma.

/** placas imitadas no processador; nem todas se declaram lentas ao abrir o contexto */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i;

/** Abre um contexto de teste, pergunta e devolve a placa ao navegador. Fora de uma página (worker, testes), `none`. */
const probe = <T,>(ask: (gl: WebGL2RenderingContext) => T, none: T): T => {
  if (typeof document === "undefined") return none;
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return none;
    const answer = ask(gl);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return answer;
  } catch {
    return none;
  }
};

/** O navegador consegue desenhar o mapa? */
export const canDraw = () => Boolean(document.createElement("canvas").getContext("2d"));

let software: boolean | undefined;
/** Após uma falha, as próximas montagens usam Canvas 2D até a página ser recarregada. */
export const preferCanvas = () => { software = true; };

/** WebGL ausente, lento ou desativado durante esta sessão da página. */
export const needsCanvas = () =>
  (software ??= probe(
    (gl) => {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return SOFTWARE.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    },
    typeof document !== "undefined",
  ));
