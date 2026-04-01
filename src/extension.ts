import * as vscode from 'vscode';
import { spawn } from 'child_process';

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

    const prompt = `Analyze the git diff and output ONLY a commit message between <<<COMMIT>>> markers.

Format: <type>(<scope>): <description>
Types: feat, fix, docs, style, refactor, test, chore
Max 72 chars, imperative mood.

Diff:
${truncatedDiff}

Output format:
<<<COMMIT>>>
<type>: <message>
<<<COMMIT>>>`;

    return new Promise((resolve, reject) => {
        const kimi = spawn(cliPath, ['-c', prompt], {
            timeout: timeout
        });

        let stdout = '';
        let stderr = '';

        kimi.stdout.on('data', (data) => {
            stdout += data.toString();
        });

        kimi.stderr.on('data', (data) => {
            stderr += data.toString();
        });

        kimi.on('close', (code) => {
            if (code !== 0 && !stdout) {
                reject(new Error(stderr || `Process exited with code ${code}`));
                return;
            }

            const message = extractCommitMessage(stdout);
            if (message) {
                resolve(message);
            } else {
                reject(new Error('Could not extract commit message from response'));
            }
        });

        kimi.on('error', (error) => {
            if (error.message.includes('ENOENT')) {
                reject(new Error(`Kimi CLI not found at "${cliPath}". Please install it or update the path in settings.`));
            } else {
                reject(error);
            }
        });
    });
}

function extractCommitMessage(response: string): string | null {
    // Try to find content between <<<COMMIT>>> markers (single line or multiline)
    const match = response.match(/<<<COMMIT>>>(.+?)<<<COMMIT>>>/);
    if (match) {
        let message = match[1].trim();
        // Remove bullet prefix if present
        message = message.replace(/^•\s*/, '');
        // Remove any quotes
        message = message.replace(/^["']|["']$/g, '');
        return message;
    }
    
    // Fallback: look for conventional commit pattern anywhere in response
    const allLines = response.split('\n');
    for (const line of allLines) {
        const trimmed = line.trim();
        // Skip noise
        if (!trimmed) continue;
        if (trimmed.includes('MCP Server')) continue;
        if (trimmed.includes('<<<COMMIT>>>')) continue;
        
        // Look for conventional commit format
        const commitMatch = trimmed.match(/(feat|fix|docs|style|refactor|test|chore)(\(.+\))?: .+/);
        if (commitMatch) {
            // Extract just the commit message part
            let message = trimmed;
            // Remove bullet prefix if present
            message = message.replace(/^•\s*/, '');
            return message;
        }
    }
    
    return null;
}

export function deactivate() {}
