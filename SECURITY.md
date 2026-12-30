# Security

## Report a vulnerability

Do not open a public issue with the details. Use
[**Report a vulnerability**](https://github.com/imrafaeldev/baak/security/advisories/new), which reaches only the maintainers.

If that page is not available, open an issue saying only that you need a private channel, with no details, and we will answer with one.

Please include the version (`baak --version`), the system, the steps and what an attacker could do. English and Portuguese are both
fine.

## Supported versions

Fixes go to the [latest release](https://github.com/imrafaeldev/baak/releases/latest).

## How Baak runs

- The service listens on `127.0.0.1` by default. To open it to a network, use HTTPS and configure `BAAK_ALLOWED_HOSTS`.
- The viewer asks for an account, created on the first visit and stored with the password hashed (Argon2id).
- Agents reach Baak as local processes of your user. Whoever can run commands as you can read its data.
- The database holds what was recorded about your system. Protect it as you protect your source code.
- Installers are not signed yet. Compare the file with `SHA256SUMS.txt` of the release.
