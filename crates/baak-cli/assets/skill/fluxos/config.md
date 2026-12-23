# baak:config — modelos e esforços por harness

Para alertas pertinentes, siga a investigação e retomada em [evidence.md](../evidence.md), inclusive sem hooks.

1. Chame `baak_config_open` (CLI: `baak config open`). Ele inicia (ou reaproveita) o painel local em 127.0.0.1 e tenta
   abrir o navegador.
2. Mostre ao usuário a URL devolvida. Se `opened` vier falso, diga que ele precisa abri-la à mão. Se a chamada
   falhar, mostre o diagnóstico: não afirme que o painel abriu.
3. Quem configura é o usuário, no painel: cinco papéis (simples, medio, alto, complexo, orquestrador) por harness.
   Não escolha modelos por ele nem edite os arquivos de agentes à mão.
4. Depois que ele disser que aplicou, confira com `baak_config_show` (CLI: `baak config doctor`) e repita os avisos de
   reinício ou aprovação de hook.

Este harness é `{{harness}}`; o perfil dele não é herdado pelos outros.
