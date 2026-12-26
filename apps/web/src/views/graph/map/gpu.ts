// O que a placa de vídeo do aparelho permite. Fica à parte do desenho para quem só precisa da resposta (o limite de nós
// do recorte) não carregar o Sigma.

/** placas imitadas no processador; nem todas se declaram lentas ao abrir o contexto */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i;

/** Abre um contexto de teste, pergunta e devolve a placa ao navegador. Fora de uma página (worker, testes), `none`. */
const probe = <T,>(caveat: boolean, ask: (gl: WebGL2RenderingContext) => T, none: T): T => {
  if (typeof document === "undefined") return none;
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: caveat });
    if (!gl) return none;
    const answer = ask(gl);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return answer;
  } catch {
    return none;
  }
};

/** O navegador consegue desenhar o mapa? */
export const canDraw = () => probe(false, () => true, false);

let imitated: boolean | undefined;
/** Sem placa de vídeo o navegador imita uma no processador: desenha igual, mas devagar. */
export const emulated = () =>
  (imitated ??= probe(
    true,
    (gl) => {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return SOFTWARE.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    },
    typeof document !== "undefined",
  ));
