# Instalar o Baak

[Voltar ao README](../README.pt-BR.md) · [English](install.en.md)

Baixe o instalador do seu sistema na
[página de releases](https://github.com/imrafaeldev/baak/releases). Ele traz
o aplicativo, o serviço local e o comando `baak`. Não é preciso ter Rust nem Node.js.

| Sistema | Arquivo | Como instalar |
| --- | --- | --- |
| Debian 12+, Ubuntu 22.04+ | `Baak_<versão>_amd64.deb` | abra o arquivo, ou `sudo apt install ./Baak_*.deb` |
| Fedora | `Baak-<versão>-1.x86_64.rpm` | abra o arquivo, ou `sudo dnf install ./Baak-*.rpm` |
| Windows 10 e 11 | `Baak_<versão>_x64-setup.exe` | abra o arquivo; não exige administrador |
| macOS 11+ | `Baak_<versão>_x64.dmg` | abra e arraste o Baak para Aplicativos. Em Mac com chip Apple, aceite instalar o Rosetta se o macOS pedir |

## Primeiro uso

Abra o **Baak**. O aplicativo inicia o serviço com um banco SQLite na sua pasta pessoal.
A primeira tela cria uma conta local para o visualizador.
Use **Escolher pasta** para criar um projeto a partir do seu código.
Depois use **Conectar agentes…** no menu da bandeja para registrar o Baak no Claude Code,
Codex, Cursor e OpenCode. Para usar PostgreSQL ou Turso, rode `baak wizard`.

- Fechar a janela deixa o Baak rodando ao lado do relógio.
- O Baak inicia com o sistema, minimizado. Desligue em **Iniciar com o sistema**.
- **Encerrar**, no menu da bandeja, fecha o aplicativo e o serviço.
- Se já houver um serviço do Baak na porta 7420, ele é reaproveitado.

O GNOME, ambiente padrão do Fedora e do Debian, só mostra ícones na bandeja com a
extensão *AppIndicator*. Sem ela, abra o Baak de novo para trazer a janela de volta e use
**Encerrar o Baak** no menu do ícone do aplicativo para fechá-lo.

## Instaladores sem assinatura

Os instaladores ainda não têm certificado pago da Microsoft nem da Apple, então a
primeira abertura mostra um aviso:

- **Windows**: no aviso do SmartScreen, escolha *Mais informações* e *Executar assim mesmo*.
- **macOS**: tente abrir o Baak uma vez, depois vá a *Ajustes do Sistema → Privacidade e
  Segurança* e escolha *Abrir Mesmo Assim*.

O arquivo `SHA256SUMS.txt` da release traz o hash de cada instalador.

## Arquivos

Dados e configurações ficam em `.local/share/baak` e `.config/baak` na sua pasta pessoal,
em todos os sistemas, e permanecem após a desinstalação. Antes de desinstalar,
`baak uninstall` retira o Baak dos agentes.

## Gerar os instaladores

No sistema a que o instalador se destina, com Rust, Node.js e os
[requisitos do Tauri](https://v2.tauri.app/start/prerequisites/):

```sh
cd apps/desktop
npm ci
npm run build
```

Os arquivos ficam em `src-tauri/target/release/bundle`.
