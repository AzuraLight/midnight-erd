# Publishing

Midnight ERD ships to two registries. The package is built from `npm run compile` + `vsce package`.
Publisher / namespace: **AzuraLight** (`azuralight09@gmail.com`).

> Bump `version` (semver) and update [CHANGELOG.md](CHANGELOG.md) before each release.

## 0. Build & verify locally

```bash
npm install
npm run compile
npx @vscode/vsce package          # produces midnight-erd-<version>.vsix
npx @vscode/vsce ls               # confirm icon.png, CHANGELOG, LICENSE are included
```

## 1. VS Code Marketplace (`vsce`)

1. Create an Azure DevOps organization, then a **Personal Access Token** with
   scope **Marketplace → Manage** (all accessible organizations).
2. Create the publisher `AzuraLight` once at <https://marketplace.visualstudio.com/manage>.
3. Publish:

```bash
npx @vscode/vsce login AzuraLight     # paste the PAT
npx @vscode/vsce publish              # or: vsce publish <newversion>
```

## 2. Open VSX (`ovsx`) — used by Cursor, VSCodium, Gitpod

1. Sign in at <https://open-vsx.org> with GitHub, agree to the publisher agreement,
   and create an **access token** in your profile.
2. Create the namespace once, then publish:

```bash
export OVSX_PAT=<token>
npx ovsx create-namespace AzuraLight
npx ovsx publish midnight-erd-<version>.vsix
```

## 3. After publishing

- Tag the release: `git tag v<version> && git push --tags`
- Update [CHANGELOG.md](CHANGELOG.md) for the next version.
- The repository is `github.com/AzuraLight/midnight-erd` (create it and push before the first release).

## Notes

- `--skip-license` is only needed for local packaging convenience; the published
  package already contains `LICENSE`.
- Tokens are personal — never commit them. Use the `OVSX_PAT` env var and `vsce login`.
