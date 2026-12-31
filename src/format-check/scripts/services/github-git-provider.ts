import fetch from 'node-fetch';
import { Settings } from "../types/settings";
import {
    IGitProvider,
    GitProviderType,
    PrStatusState,
    PrThreadStatus,
    PrChangeType,
    PrCommentThread,
    PrFileChange,
    PrStatusContext
} from "../types/git-provider";

/**
 * GitHub API response types.
 */
interface GitHubPullRequestFile {
    filename: string;
    status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed' | 'unchanged';
    additions: number;
    deletions: number;
    changes: number;
    patch?: string;
    sha: string;
}

interface GitHubPullRequestComment {
    id: number;
    body: string;
    path: string;
    line: number;
    side: 'LEFT' | 'RIGHT';
    start_line?: number;
    original_line?: number;
    original_start_line?: number;
    user: {
        login: string;
    };
    created_at: string;
    in_reply_to_id?: number;
}

interface GitHubIssueComment {
    id: number;
    body: string;
    user: {
        login: string;
    };
    created_at: string;
}

interface GitHubCommitStatus {
    state: 'pending' | 'success' | 'failure' | 'error';
    context: string;
    description: string;
    target_url?: string;
}

/**
 * Maps provider-agnostic PrStatusState to GitHub commit status state.
 */
function mapToGitHubStatusState(status: PrStatusState): 'pending' | 'success' | 'failure' | 'error' {
    switch (status) {
        case PrStatusState.Pending:
            return 'pending';
        case PrStatusState.Succeeded:
            return 'success';
        case PrStatusState.Failed:
            return 'failure';
        case PrStatusState.Error:
            return 'error';
        default:
            return 'pending';
    }
}

/**
 * Maps GitHub file status to provider-agnostic PrChangeType.
 */
function mapFromGitHubFileStatus(status: string): PrChangeType {
    switch (status) {
        case 'added':
            return PrChangeType.Add;
        case 'modified':
        case 'changed':
            return PrChangeType.Edit;
        case 'removed':
            return PrChangeType.Delete;
        default:
            return PrChangeType.None;
    }
}

/**
 * Parses the patch text to extract changed line numbers.
 * GitHub patches use the unified diff format with @@ -old,count +new,count @@ headers.
 */
function parseChangedLinesFromPatch(patch: string | undefined): number[] {
    if (!patch) {
        return [];
    }

    const lineChanges: number[] = [];
    const lines = patch.split('\n');
    let currentNewLine = 0;

    for (const line of lines) {
        // Parse hunk header: @@ -oldStart,oldCount +newStart,newCount @@
        const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (hunkMatch) {
            currentNewLine = parseInt(hunkMatch[1], 10);
            continue;
        }

        if (currentNewLine === 0) {
            continue;
        }

        if (line.startsWith('+') && !line.startsWith('+++')) {
            // Added line
            lineChanges.push(currentNewLine);
            currentNewLine++;
        } else if (line.startsWith('-') && !line.startsWith('---')) {
            // Removed line - don't increment new line counter
        } else if (line.startsWith(' ')) {
            // Context line
            currentNewLine++;
        }
    }

    return lineChanges;
}

/**
 * GitHub implementation of the IGitProvider interface.
 * Uses the GitHub REST API to provide pull request operations.
 */
export class GitHubGitProvider implements IGitProvider {
    private readonly apiUrl: string;
    private readonly owner: string;
    private readonly repo: string;
    private readonly token: string;
    private readonly pullRequestId: number;

    constructor(private settings: Settings) {
        this.apiUrl = settings.Environment.gitHubApiUrl || 'https://api.github.com';
        this.owner = settings.Environment.gitHubOwner!;
        this.repo = settings.Environment.gitHubRepo!;
        this.token = settings.Parameters.token;
        this.pullRequestId = settings.Environment.pullRequestId;

        if (!this.owner || !this.repo) {
            throw new Error("GitHub owner and repo must be set in the environment settings.");
        }
    }

    getType(): GitProviderType {
        return GitProviderType.GitHub;
    }

    private getHeaders(): Record<string, string> {
        return {
            'Authorization': `token ${this.token}`,
            'Accept': 'application/vnd.github.v3+json',
            'Content-Type': 'application/json'
        };
    }

    async getPullRequestChanges(): Promise<PrFileChange[]> {
        const url = `${this.apiUrl}/repos/${this.owner}/${this.repo}/pulls/${this.pullRequestId}/files?per_page=100`;
        console.log(`Fetching PR files from ${url}`);

        const response = await fetch(url, {
            headers: this.getHeaders()
        });

        if (!response.ok) {
            throw new Error(`Failed to fetch PR files: ${response.status} ${response.statusText}`);
        }

        const files = await response.json() as GitHubPullRequestFile[];
        const result: PrFileChange[] = [];

        for (const file of files) {
            const lineChanges = parseChangedLinesFromPatch(file.patch);
            
            result.push({
                filePath: file.filename,
                commitId: file.sha,
                changeType: mapFromGitHubFileStatus(file.status),
                lineChanges: lineChanges
            });
        }

        return result;
    }

    async getThreads(): Promise<PrCommentThread[]> {
        const threads: PrCommentThread[] = [];

        // Fetch PR review comments (line-specific comments)
        const reviewCommentsUrl = `${this.apiUrl}/repos/${this.owner}/${this.repo}/pulls/${this.pullRequestId}/comments?per_page=100`;
        console.log(`Fetching PR review comments from ${reviewCommentsUrl}`);

        const reviewResponse = await fetch(reviewCommentsUrl, {
            headers: this.getHeaders()
        });

        if (reviewResponse.ok) {
            const reviewComments = await reviewResponse.json() as GitHubPullRequestComment[];
            
            // Group comments by their thread (using in_reply_to_id or id)
            const commentMap = new Map<number, GitHubPullRequestComment>();
            const rootComments: GitHubPullRequestComment[] = [];

            for (const comment of reviewComments) {
                commentMap.set(comment.id, comment);
                if (!comment.in_reply_to_id) {
                    rootComments.push(comment);
                }
            }

            for (const rootComment of rootComments) {
                const threadComments = reviewComments.filter(
                    c => c.id === rootComment.id || c.in_reply_to_id === rootComment.id
                );

                threads.push({
                    id: rootComment.id.toString(),
                    comments: threadComments.map(c => ({
                        id: c.id.toString(),
                        content: c.body,
                        author: c.user.login,
                        createdDate: new Date(c.created_at)
                    })),
                    status: PrThreadStatus.Active,
                    filePath: rootComment.path,
                    lineStart: {
                        filePath: rootComment.path,
                        line: rootComment.line || rootComment.original_line || 0,
                        offset: 1
                    },
                    lineEnd: {
                        filePath: rootComment.path,
                        line: rootComment.line || rootComment.original_line || 0,
                        offset: 2
                    }
                });
            }
        }

        // Fetch issue comments (general PR comments)
        const issueCommentsUrl = `${this.apiUrl}/repos/${this.owner}/${this.repo}/issues/${this.pullRequestId}/comments?per_page=100`;
        console.log(`Fetching PR issue comments from ${issueCommentsUrl}`);

        const issueResponse = await fetch(issueCommentsUrl, {
            headers: this.getHeaders()
        });

        if (issueResponse.ok) {
            const issueComments = await issueResponse.json() as GitHubIssueComment[];

            for (const comment of issueComments) {
                // Only include comments with our preamble as threads
                if (comment.body.includes('[DotNetFormatTask][Automated]')) {
                    threads.push({
                        id: comment.id.toString(),
                        comments: [{
                            id: comment.id.toString(),
                            content: comment.body,
                            author: comment.user.login,
                            createdDate: new Date(comment.created_at)
                        }],
                        status: PrThreadStatus.Active
                    });
                }
            }
        }

        return threads;
    }

    async createThread(thread: PrCommentThread): Promise<PrCommentThread> {
        if (thread.filePath && thread.lineStart) {
            // Create a review comment on a specific line
            const url = `${this.apiUrl}/repos/${this.owner}/${this.repo}/pulls/${this.pullRequestId}/comments`;
            
            const body = {
                body: thread.comments[0]?.content || '',
                commit_id: this.settings.Environment.pullRequestSourceCommit,
                path: thread.filePath,
                line: thread.lineStart.line,
                side: 'RIGHT'
            };

            console.log(`Creating PR review comment on ${thread.filePath}:${thread.lineStart.line}`);

            const response = await fetch(url, {
                method: 'POST',
                headers: this.getHeaders(),
                body: JSON.stringify(body)
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`Failed to create PR review comment: ${response.status} ${response.statusText} - ${errorText}`);
            }

            const createdComment = await response.json() as GitHubPullRequestComment;

            return {
                id: createdComment.id.toString(),
                comments: [{
                    id: createdComment.id.toString(),
                    content: createdComment.body,
                    author: createdComment.user.login,
                    createdDate: new Date(createdComment.created_at)
                }],
                status: PrThreadStatus.Active,
                filePath: createdComment.path,
                lineStart: {
                    filePath: createdComment.path,
                    line: createdComment.line,
                    offset: 1
                }
            };
        } else {
            // Create an issue comment (general PR comment)
            const url = `${this.apiUrl}/repos/${this.owner}/${this.repo}/issues/${this.pullRequestId}/comments`;
            
            const body = {
                body: thread.comments[0]?.content || ''
            };

            console.log(`Creating PR issue comment`);

            const response = await fetch(url, {
                method: 'POST',
                headers: this.getHeaders(),
                body: JSON.stringify(body)
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`Failed to create PR issue comment: ${response.status} ${response.statusText} - ${errorText}`);
            }

            const createdComment = await response.json() as GitHubIssueComment;

            return {
                id: createdComment.id.toString(),
                comments: [{
                    id: createdComment.id.toString(),
                    content: createdComment.body,
                    author: createdComment.user.login,
                    createdDate: new Date(createdComment.created_at)
                }],
                status: PrThreadStatus.Active
            };
        }
    }

    async updateThread(threadId: string, status: PrThreadStatus): Promise<void> {
        // GitHub doesn't have a direct concept of "closing" a review comment thread.
        // For resolved issues, we can minimize the comment or add a reply.
        // Here we'll add a reply indicating resolution for closed status.
        
        if (status === PrThreadStatus.Closed || status === PrThreadStatus.Resolved) {
            // For review comments, reply to the thread
            const url = `${this.apiUrl}/repos/${this.owner}/${this.repo}/pulls/${this.pullRequestId}/comments/${threadId}/replies`;
            
            const body = {
                body: '✅ Formatting issue resolved.'
            };

            console.log(`Adding resolution reply to comment thread ${threadId}`);

            const response = await fetch(url, {
                method: 'POST',
                headers: this.getHeaders(),
                body: JSON.stringify(body)
            });

            if (!response.ok) {
                // If reply fails (e.g., it's an issue comment, not a review comment),
                // try to minimize or just log
                console.warn(`Could not reply to thread ${threadId}: ${response.status} ${response.statusText}`);
            }
        }
    }

    async updatePullRequestStatus(
        status: PrStatusState,
        description: string,
        context: PrStatusContext
    ): Promise<void> {
        const url = `${this.apiUrl}/repos/${this.owner}/${this.repo}/statuses/${this.settings.Environment.pullRequestSourceCommit}`;
        
        const body: GitHubCommitStatus = {
            state: mapToGitHubStatusState(status),
            context: context.genre ? `${context.genre}/${context.name}` : context.name,
            description: description
        };

        console.log(`Setting commit status '${body.context}' to: ${body.state}`);

        const response = await fetch(url, {
            method: 'POST',
            headers: this.getHeaders(),
            body: JSON.stringify(body)
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Failed to create commit status: ${response.status} ${response.statusText} - ${errorText}`);
        }
    }
}

/**
 * Factory function to create a GitHubGitProvider instance.
 */
export async function getGitHubGitProvider(settings: Settings): Promise<GitHubGitProvider> {
    return new GitHubGitProvider(settings);
}
