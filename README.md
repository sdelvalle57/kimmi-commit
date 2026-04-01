# Kimi Commit

✨ Generate intelligent Git commit messages using your local Kimi CLI.

## Features

- One-click commit message generation from staged changes
- Conventional Commits format (feat:, fix:, docs:, style:, refactor:, test:, chore:)
- Smart diff truncation for large changes
- Zero additional AI costs (uses your local Kimi CLI)

## Requirements

- VS Code 1.85+
- [Kimi CLI](https://platform.moonshot.cn/docs/cli) installed and in PATH

## Installation

1. Install the extension from VS Code marketplace
2. Ensure Kimi CLI is installed: `npm install -g kimi-cli` or follow [official docs](https://platform.moonshot.cn/docs/cli)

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

## Contributing

Contributions are welcome! Please open an issue or submit a pull request.

## License

MIT
