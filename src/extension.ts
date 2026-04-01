import * as vscode from 'vscode';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export function activate(context: vscode.ExtensionContext) {
    const disposable = vscode.commands.registerCommand('kimiCommit.generate', async () => {
        try {
            const gitExtension = vscode.extensions.getExtension('vscode.git')?.exports;
            if (!gitExtension) {
                vscode.window.showErrorMessage('Git extension not found');
                return;
            }

            const api = gitExtension.getAPI(1);
            if (!api) {
                vscode.window.showErrorMessage('Git API not available');
                return;
            }

            const repository = api.repositories[0];
            if (!repository) {
                vscode.window.showErrorMessage('No Git repository found');
                return;
            }

            // Check if there are staged changes
            const diff = await repository.diff(true);
            if (!diff || diff.trim().length === 0) {
                vscode.window.showWarningMessage('No staged changes found. Stage your changes first with "git add".');
                return;
            }

            const config = vscode.workspace.getConfiguration('kimiCommit');
            const cliPath = config.get<string>('cliPath', 'kimi');
            const timeout = config.get<number>('timeout', 30000);
            const maxDiffSize = config.get<number>('maxDiffSize', 8000);

            // Show progress notification
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: 'Generating commit message with Kimi...',
                cancellable: false
            }, async () => {
                const message = await generateCommitMessage(diff, cliPath, timeout, maxDiffSize);
                if (message) {
                    repository.inputBox.value = message;
                    vscode.window.showInformationMessage('Commit message generated!');
                }
            });
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Failed to generate commit message: ${errorMessage}`);
        }
    });

    context.subscriptions.push(disposable);
}

async function generateCommitMessage(
    diff: string,
    cliPath: string,
    timeout: number,
    maxDiffSize: number
): Promise<string | null> {
    // Truncate diff if too large
    let truncatedDiff = diff;
    if (diff.length > maxDiffSize) {
        truncatedDiff = diff.substring(0, maxDiffSize) + '\n\n... (diff truncated)';
    }

    const prompt = `Analyze the following git diff and generate a concise commit message following the Conventional Commits format.

Rules:
- Use format: <type>(<scope>): <description>
- Types: feat, fix, docs, style, refactor, test, chore
- Keep it under 72 characters
- Use imperative mood (e.g., "add" not "added")
- Be specific but concise

Git diff:
\`\`\`
${truncatedDiff}
\`\`\`

Respond with ONLY the commit message, no quotes, no explanation:`;

    try {
        const { stdout, stderr } = await execAsync(
            `${cliPath} -c "${escapeShellArg(prompt)}"`,
            { timeout, maxBuffer: 1024 * 1024 }
        );

        if (stderr && !stdout) {
            throw new Error(stderr);
        }

        // Clean up the response
        let message = stdout.trim();
        
        // Remove surrounding quotes if present
        message = message.replace(/^["']|["']$/g, '');
        
        // Remove "Commit message:" prefix if present
        message = message.replace(/^commit message:\s*/i, '');
        
        // Take only the first line if multiple lines
        message = message.split('\n')[0].trim();

        if (!message) {
            throw new Error('Empty response from Kimi CLI');
        }

        return message;
    } catch (error) {
        if (error instanceof Error) {
            if (error.message.includes('ENOENT')) {
                throw new Error(`Kimi CLI not found at "${cliPath}". Please install it or update the path in settings.`);
            }
            if (error.message.includes('ETIMEDOUT')) {
                throw new Error('Request timed out. Try increasing the timeout in settings.');
            }
        }
        throw error;
    }
}

function escapeShellArg(arg: string): string {
    return arg.replace(/["\\$`]/g, '\\$&');
}

export function deactivate() {}
