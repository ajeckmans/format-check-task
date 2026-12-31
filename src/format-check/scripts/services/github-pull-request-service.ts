import * as gi from "azure-devops-node-api/interfaces/GitInterfaces";
import fetch from 'node-fetch';
import {PullRequestClient} from "../types/pull-request-client";
import {Settings} from "../types/settings";

const pageSize = 100;

interface GitHubFile {
    filename: string;
    status: string;
    patch?: string;
}

interface GitHubReviewComment {
    id: number;
    body: string;
    path: string;
    in_reply_to_id?: number;
}

/**
 * Extracts line numbers (in the new version of the file) from a GitHub file patch.
 *
 * @returns `added`: the added or modified lines. `commentable`: all lines in the diff, which are the only lines GitHub
 * accepts review comments on.
 */
export function parsePatch(patch: string | undefined): { added: number[], commentable: number[] } {
    const added: number[] = [];
    const commentable: number[] = [];
    let line = 0;

    for (const text of patch?.split('\n') ?? []) {
        const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text);
        if (hunk) {
            line = parseInt(hunk[1], 10);
        } else if (text.startsWith('+')) {
            added.push(line);
            commentable.push(line++);
        } else if (text.startsWith(' ')) {
            commentable.push(line++);
        }
    }

    return {added, commentable};
}

/**
 * Pull request operations for repositories hosted on GitHub. Review comments and commit statuses are translated from and
 * to the Azure DevOps types used by the rest of the task.
 */
export class GitHubPullRequestService implements PullRequestClient {
    private readonly repositoryUrl: string;
    private readonly pullRequestUrl: string;
    private files: Promise<GitHubFile[]> | undefined;

    constructor(private settings: Settings) {
        this.repositoryUrl = `https://api.github.com/repos/${settings.Environment.repoId}`;
        this.pullRequestUrl = `${this.repositoryUrl}/pulls/${settings.Environment.gitHubPullRequestNumber}`;
    }

    async updatePullRequestStatus(status: gi.GitStatusState, getStatusDescription: (status: gi.GitStatusState) => string): Promise<void> {
        const context = this.settings.Parameters.statusCheckContext;
        if (!context) {
            throw new Error("statusCheckContext is not set in the settings");
        }

        console.log(`Setting status check '${context.genre}/${context.name}' to: ${gi.GitStatusState[status]}`);

        await this.request('POST', `${this.repositoryUrl}/statuses/${this.settings.Environment.pullRequestSourceCommit}`, {
            state: toGitHubState(status),
            description: getStatusDescription(status),
            context: `${context.genre}/${context.name}`
        });
    }

    async getPullRequestChanges(): Promise<gi.GitChange[]> {
        return (await this.getFiles()).map(file => ({
            changeType: toChangeType(file.status),
            item: {
                path: `/${file.filename}`,
                commitId: this.settings.Environment.pullRequestSourceCommit
            },
            changes: [{addedLines: parsePatch(file.patch).added.map(lineNumber => ({lineNumber}))}]
        }));
    }

    async getThreads(): Promise<gi.GitPullRequestCommentThread[]> {
        const comments = await this.getAllPages<GitHubReviewComment>(`${this.pullRequestUrl}/comments`);
        return comments.filter(comment => !comment.in_reply_to_id).map(comment => ({
            id: comment.id,
            status: gi.CommentThreadStatus.Active,
            comments: [{content: comment.body}],
            threadContext: {filePath: `/${comment.path}`}
        }));
    }

    /**
     * GitHub's REST API cannot resolve a review thread, so closing a thread deletes the task's comment.
     * Any other update is a no-op, because an existing comment is always active.
     */
    async updateThread(commentThread: gi.GitPullRequestCommentThread, existingThreadId: number): Promise<gi.GitPullRequestCommentThread> {
        if (commentThread.status === gi.CommentThreadStatus.Closed) {
            await this.request('DELETE', `${this.repositoryUrl}/pulls/comments/${existingThreadId}`);
        }
        return commentThread;
    }

    /**
     * Creates a review comment. GitHub rejects comments on lines outside the diff, so issues on those lines are logged
     * as pipeline warnings instead.
     */
    async createThread(thread: gi.GitPullRequestCommentThread): Promise<gi.GitPullRequestCommentThread> {
        const path = thread.threadContext!.filePath!.replace(/^\//, '');
        const {line, offset} = thread.threadContext!.rightFileStart!;
        const body = thread.comments![0].content!;

        const file = (await this.getFiles()).find(f => f.filename === path);
        if (!parsePatch(file?.patch).commentable.includes(line!)) {
            console.log(`##vso[task.logissue type=warning;sourcepath=${escapeProperty(path)};linenumber=${line};columnnumber=${offset}]${escapeData(body)}`);
            return thread;
        }

        await this.request('POST', `${this.pullRequestUrl}/comments`, {
            body,
            commit_id: this.settings.Environment.pullRequestSourceCommit,
            path,
            line,
            side: 'RIGHT'
        });
        return thread;
    }

    private getFiles(): Promise<GitHubFile[]> {
        // A failed request is not cached, so that the caller can retry
        this.files ??= this.getAllPages<GitHubFile>(`${this.pullRequestUrl}/files`).catch(error => {
            this.files = undefined;
            throw error;
        });
        return this.files;
    }

    private async getAllPages<T>(url: string): Promise<T[]> {
        const items: T[] = [];
        for (let page = 1; ; page++) {
            const response = await this.request('GET', `${url}?per_page=${pageSize}&page=${page}`);
            const pageItems = await response.json() as T[];
            items.push(...pageItems);
            if (pageItems.length < pageSize) {
                return items;
            }
        }
    }

    private async request(method: string, url: string, body?: object) {
        const response = await fetch(url, {
            method,
            headers: {
                'Accept': 'application/vnd.github+json',
                'Authorization': `Bearer ${this.settings.Parameters.token}`,
                'User-Agent': 'format-check-task',
                'X-GitHub-Api-Version': '2022-11-28'
            },
            body: body && JSON.stringify(body)
        });
        if (!response.ok) {
            throw new Error(`GitHub request ${method} ${url} failed with status ${response.status}: ${await response.text()}`);
        }
        return response;
    }
}

function toGitHubState(status: gi.GitStatusState): string {
    switch (status) {
        case gi.GitStatusState.Pending:
            return 'pending';
        case gi.GitStatusState.Succeeded:
            return 'success';
        case gi.GitStatusState.Failed:
            return 'failure';
        default:
            return 'error';
    }
}

function toChangeType(status: string): gi.VersionControlChangeType {
    switch (status) {
        case 'added':
        case 'copied':
            return gi.VersionControlChangeType.Add;
        case 'removed':
            return gi.VersionControlChangeType.Delete;
        case 'renamed':
            return gi.VersionControlChangeType.Rename;
        default:
            return gi.VersionControlChangeType.Edit;
    }
}

function escapeData(value: string): string {
    return value.replace(/%/g, '%AZP25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(value: string): string {
    return escapeData(value).replace(/;/g, '%3B').replace(/]/g, '%5D');
}
