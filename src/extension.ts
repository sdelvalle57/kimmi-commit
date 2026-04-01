import * as vscode from 'vscode';
import { spawn } from 'child_process';
import * as crypto from 'crypto';

// Simple LRU cache for commit messages
class CommitMessageCache {
    private cache = new Map<string, { message: string; timestamp: number }>();
    private readonly maxSize: number;
    private readonly ttlMs: number;

    constructor(maxSize = 10, ttlMinutes = 5) {
        this.maxSize = maxSize;
        this.ttlMs = ttlMinutes * 60 * 1000;
    }

    private hashDiff(diff: string): string {
        return crypto.createHash('md5').update(diff).digest('hex') as string;
    }

    get(diff: string): string | undefined {
        const key = this.hashDiff(diff);
        const entry = this.cache.get(key);
        if (!entry) return undefined;
        
        // Check if expired
        if (Date.now() - entry.timestamp > this.ttlMs) {
            this.cache.delete(key);
            return undefined;
        }
        return entry.message;
    }

    set(diff: string, message: string): void {
        const key = this.hashDiff(diff);
        
        // Evict oldest if at capacity
        if (this.cache.size >= this.maxSize) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey) {
                this.cache.delete(oldestKey);
            }
        }
        
        this.cache.set(key, { message, timestamp: Date.now() });
    }

    clear(): void {
        this.cache.clear();
    }
}

// Global cache instance
const messageCache = new CommitMessageCache();

export function activate(context: vscode.ExtensionContext) {
    // Register cache clear command
    const clearCacheCmd = vscode.commands.registerCommand('kimiCommit.clearCache', () => {
        messageCache.clear();
        vscode.window.showInformationMessage('Kimi Commit cache cleared');
    });

    const disposable = vscode.commands.registerCommand('kimiCommit.generate', async () => {
        let cancellationToken: vscode.CancellationTokenSource | undefined;
        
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
            const streaming = config.get<boolean>('streaming', true);

            // Check cache first
            const cachedMessage = messageCache.get(diff);
            if (cachedMessage) {
                repository.inputBox.value = cachedMessage;
                vscode.window.showInformationMessage('Commit message loaded from cache!');
                return;
            }

            // Show progress notification with cancellation
            cancellationToken = new vscode.CancellationTokenSource();
            
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: 'Generating commit message with Kimi...',
                cancellable: true
            }, async (progress, token) => {
                // Link external cancellation to internal token
                token.onCancellationRequested(() => {
                    cancellationToken?.cancel();
                });

                try {
                    const message = await generateCommitMessage(
                        diff, 
                        cliPath, 
                        timeout, 
                        maxDiffSize,  
                        streaming,
                        cancellationToken!.token
                    );
                    
                    if (message) {
                        repository.inputBox.value = message;
                        messageCache.set(diff, message);
                        vscode.window.showInformationMessage('Commit message generated!');
                    }
                } catch (error) {
                    if ((error as Error).message === 'Cancelled') {
                        vscode.window.showInformationMessage('Commit message generation cancelled');
                        return;
                    }
                    throw error;
                }
            });
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Failed to generate commit message: ${errorMessage}`);
        } finally {
            cancellationToken?.dispose();
        }
    });

    context.subscriptions.push(disposable, clearCacheCmd);
}

async function generateCommitMessage(
    diff: string,
    cliPath: string,
    timeout: number,
    maxDiffSize: number,
    streaming: boolean,
    cancellationToken: vscode.CancellationToken
): Promise<string | null> {
    // Check for cancellation
    if (cancellationToken.isCancellationRequested) {
        throw new Error('Cancelled');
    }

    // Smart diff truncation - prioritize important files
    let processedDiff = diff;
    if (diff.length > maxDiffSize) {
        processedDiff = smartTruncateDiff(diff, maxDiffSize);
    }

    const prompt = `Analyze the git diff and output ONLY a commit message between <<<COMMIT>>> markers.

Format: <type>(<scope>): <description>
Types: feat, fix, docs, style, refactor, test, chore
Max 72 chars, imperative mood.

Diff:
${processedDiff}

Output format:
<<<COMMIT>>>
<type>: <message>
<<<COMMIT>>>`;

    return new Promise((resolve, reject) => {
        const args = streaming 
            ? ['-c', prompt]  // Streaming mode
            : ['-c', prompt]; // Could add --no-stream flag if CLI supports it

        const kimi = spawn(cliPath, args, {
            timeout: timeout
        });

        let stdout = '';
        let stderr = '';
        let isResolved = false;

        // Handle cancellation
        const onCancel = () => {
            if (!isResolved) {
                isResolved = true;
                kimi.kill('SIGTERM');
                reject(new Error('Cancelled'));
            }
        };
        cancellationToken.onCancellationRequested(onCancel);

        if (streaming) {
            // Process streaming output for faster response
            kimi.stdout.on('data', (data) => {
                stdout += data.toString();
                
                // Try to extract early if we have a complete message
                if (!isResolved && stdout.includes('<<<COMMIT>>>')) {
                    const message = extractCommitMessage(stdout);
                    if (message && !isResolved) {
                        isResolved = true;
                        kimi.kill('SIGTERM');
                        resolve(message);
                    }
                }
            });
        } else {
            kimi.stdout.on('data', (data) => {
                stdout += data.toString();
            });
        }

        kimi.stderr.on('data', (data) => {
            stderr += data.toString();
        });

        kimi.on('close', (code) => {
            if (isResolved) return;
            isResolved = true;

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
            if (isResolved) return;
            isResolved = true;

            if (error.message.includes('ENOENT')) {
                reject(new Error(`Kimi CLI not found at "${cliPath}". Please install it or update the path in settings.`));
            } else {
                reject(error);
            }
        });
    });
}

/**
 * Smart diff truncation that preserves important context
 */
function smartTruncateDiff(diff: string, maxSize: number): string {
    const lines = diff.split('\n');
    const importantLines: string[] = [];
    const lessImportantLines: string[] = [];
    
    // Separate important lines (file headers, additions) from less important (large deletions)
    for (const line of lines) {
        if (line.startsWith('diff --git') || 
            line.startsWith('+++ ') || 
            line.startsWith('--- ') ||
            line.startsWith('+') && !line.startsWith('+++')) {
            importantLines.push(line);
        } else if (line.startsWith('-') && !line.startsWith('---')) {
            // Deletions are less important for commit message generation
            lessImportantLines.push(line);
        } else {
            importantLines.push(line);
        }
    }
    
    // Build result prioritizing important lines
    let result = importantLines.join('\n');
    
    // Add less important lines if we have room
    for (const line of lessImportantLines) {
        if (result.length + line.length + 1 > maxSize * 0.9) {
            break;
        }
        result += '\n' + line;
    }
    
    return result.substring(0, maxSize) + '\n\n... (diff truncated)';
}

function extractCommitMessage(response: string): string | null {
    // Try to find content between <<<COMMIT>>> markers (single line or multiline)
    const match = response.match(/<<<COMMIT>>>(.+?)<<<COMMIT>>>/s);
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
        const commitMatch = trimmed.match(/^(feat|fix|docs|style|refactor|test|chore)(\(.+\))?: .+/);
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

export function deactivate() {
    messageCache.clear();
}
