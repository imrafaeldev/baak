# Perguntas frequentes

[Voltar ao README](../README.pt-BR.md) · [Todos os documentos](README.pt-BR.md) · [English](faq.en.md)

## Privacidade

### Meu código ou meus dados saem do computador?

Por padrão, não. O serviço roda na sua máquina e só responde nela. Os projetos ficam em um arquivo SQLite na sua pasta pessoal. O
Baak não tem conta on-line e não envia dados de uso para nós.

Os dados vão para outro lugar quando você escolhe:

- você usa um banco PostgreSQL ou Turso hospedado por terceiros;
- você liga os embeddings com um endereço externo, o que também exige `BAAK_EMBEDDINGS_REMOTO=1`;
- você abre o serviço para a sua rede.

O seu agente é outro programa. O que ele lê do Baak segue os termos de privacidade dele e do modelo que ele usa.

### O que o Baak conta sobre o uso?

Ele conta quais fatos foram devolvidos, lidos e usados, para mostrar a saúde do grafo. As contagens ficam no seu próprio banco.
`BAAK_TELEMETRY=0` desliga.

### Um segredo pode parar no grafo?

Os agentes são orientados a não registrar segredos, e o Baak recusa uma escrita que pareça conter um, a menos que uma pessoa
confirme. Nenhum filtro pega tudo, então cuide do banco como você cuida do código.

### Onde ficam os meus arquivos?

Em `.local/share/baak` (dados) e `.config/baak` (configuração), na sua pasta pessoal, em todos os sistemas. Copie a primeira para
fazer um backup, com o Baak fechado.

## Uso

### Preciso registrar tudo à mão?

Não. Depois de conectado, o agente consulta o Baak antes de explorar e registra o que descobriu ao fechar a tarefa. Você revisa
no visualizador o que importa.

### Tem custo?

O Baak é gratuito e de código aberto, com a licença MIT. O seu agente tem o custo dele, e o que ele lê do Baak conta como contexto,
como qualquer texto.

### Economiza tokens?

Pode economizar, porque o agente recebe um resumo curto em vez de ler os mesmos arquivos de novo. Não publicamos uma economia: as
[medições que temos](contexto-baak.md#ensaio-da-primeira-etapa) comparam versões do Baak, e não uma sessão com e sem ele.
Você pode [medir com o seu agente](medir-com-e-sem-baak.md): o relatório mostra acertos, tempo e tokens nas duas situações.

### Quais agentes funcionam?

Claude Code, Codex, Cursor e OpenCode têm configuração automática. Qualquer outro cliente MCP pode iniciar o `baak mcp` por stdio.
Veja o [início rápido](quickstart.pt-BR.md#3-conecte-o-seu-agente).

### Serve para uma linguagem que não seja Go, Rust ou TypeScript?

Sim. Os fatos citam arquivos e linhas de qualquer linguagem. Só a extração opcional depende do formato.

### Uma equipe pode compartilhar um projeto?

Sim, com um banco PostgreSQL ou Turso em comum. Cada pessoa roda o Baak na própria máquina, apontando para ele. Neon e Supabase
ainda não foram validados com bancos reais. Veja [operação](operacao.md#postgresql-gerenciado-neon-e-supabase).

Quem só precisa consultar pode usar o visualizador de outra pessoa, com uma
[conta de leitura](operacao.md#contas-e-papéis-no-visualizador).

### Funciona sem internet?

Sim. O serviço é local, e o visualizador também pode
[guardar uma cópia para editar sem rede](operacao.md#cache-de-leitura-e-uso-offline).

## Instalação

### Por que o sistema avisa sobre o instalador?

Os instaladores ainda não têm um certificado pago. O [guia de instalação](install.pt-BR.md#instaladores-sem-assinatura) mostra como
abrir, e o `SHA256SUMS.txt` de cada versão permite conferir o arquivo.

### Como mudo o idioma?

Use o botão de paleta no canto superior direito e depois **Idioma**. Para o terminal e os agentes, veja
[Idiomas](i18n.pt-BR.md#como-escolher-o-idioma).

### Como removo?

Rode `baak uninstall` para tirar o Baak dos agentes e remova o aplicativo como qualquer outro. Os seus dados ficam até você apagar
as pastas [acima](#onde-ficam-os-meus-arquivos).
