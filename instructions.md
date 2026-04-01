# Kimi Commit

✨ Generate intelligent Git commit messages using your local Kimi CLI.

## Features

- One-click commit message generation from staged changes
- Conventional Commits format (feat:, fix:, etc.)
- Smart diff truncation for large changes
- Zero additional AI costs (uses your local Kimi CLI)

## Requirements

- VS Code 1.85+
- [Kimi CLI](https://platform.moonshot.cn/docs/cli) installed and in PATH

## Usage

1. Stage your changes (`git add`)
2. Click the ✨ button in the Source Control message box
3. Or run: `Generate Commit Message` from Command Palette

## Extension Settings

- `kimiCommit.cliPath`: Path to Kimi CLI (default: "kimi")
- `kimiCommit.timeout`: Generation timeout in ms (default: 30000)
- `kimiCommit.maxDiffSize`: Max diff size in chars (default: 8000)

## Known Issues

- Kimi CLI must be installed separately
- Large diffs are truncated to prevent timeouts

## Release Notes

### 1.0.0

Initial release with core functionality.

## Development

### Build

```bash
npm install
npm run compile
```

### Run in debug mode

Press F5 in VS Code to open a new window with the extension loaded.

### Package

```bash
npm install -g vsce
vsce package
```
