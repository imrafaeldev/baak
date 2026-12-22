# Primeiros passos com o Baak

[Voltar ao README](../README.pt-BR.md) · [English](quickstart.en.md)

Este guia usa um banco SQLite local para conectar o Codex ao Baak e registrar
um fato de exemplo.

## Compilar e iniciar

Instale Rust 1.89 ou posterior e Node.js 22 ou posterior. Na raiz do repositório,
compile a interface web e a CLI.

```sh
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --locked -p baak-cli
```

Prepare um diretório temporário e abra o assistente.

```sh
DB_DIR="$(mktemp -d)"
DB_URL="sqlite:$DB_DIR/example.db"
printf 'Arquivo SQLite: %s\n' "$DB_DIR/example.db"
BAAK_LANG=pt-BR target/debug/baak wizard
```

Escolha `sqlite`, informe o caminho exibido pelo `printf`, mantenha os perfis
de agentes e confirme. Em seguida, crie o projeto e inicie o servidor.

```sh
target/debug/baak project create example --root "$DB_DIR"
target/debug/baak serve
```

Abra [127.0.0.1:7420](http://127.0.0.1:7420) e selecione **example**. A
interface usa o idioma escolhido no assistente. Mantenha `DB_URL` disponível
para conectar o MCP e conserve o arquivo SQLite enquanto o registro apontar
para ele.

## Conectar o Codex

Na raiz do repositório, confira a prévia da integração.

```sh
BAAK_LANG=pt-BR target/debug/baak install --targets codex --project example \
  --database-url "$DB_URL" --dry-run
```

Para registrar o servidor MCP, a skill e os hooks, execute o mesmo comando
sem `--dry-run`. O instalador preserva um registro `baak` existente gerenciado
pelo usuário e informa o resultado. Abra uma nova sessão do Codex para que
ela carregue o registro. Peça ao Codex para verificar a conexão e chamar
`baak_context` com o projeto `example` e uma consulta curta.

Peça ao Codex para registrar este fato no projeto `example` com `baak_record`.

> O projeto de exemplo tem um grafo de conhecimento.

Peça ao Codex para recuperar o fato com `baak_context`. No navegador, abra
**Busca** no projeto e pesquise por um trecho do fato. O Baak preserva o texto
como foi registrado.

Se o Codex não conectar, confira se o instalador preservou um registro
existente, confirme que o executável e o banco ainda estão nos mesmos
caminhos e abra uma nova sessão. Para testar o protocolo MCP separadamente,
use o teste com banco descartável.

```sh
python3 scripts/test_i18n_mcp.py target/debug/baak
```

O teste verifica a conexão MCP, a lista de ferramentas, o registro do fato,
a consulta de contexto e a pesquisa web.
