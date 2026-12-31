import { IGitApi } from "azure-devops-node-api/GitApi";
import * as gi from "azure-devops-node-api/interfaces/GitInterfaces";
import { GitPullRequestCommentThread } from "azure-devops-node-api/interfaces/GitInterfaces";
import { Settings } from "../types/settings";
import { BaseGitApiService } from "./base-git-api-service";
import fetch from 'node-fetch';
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
 * Maps provider-agnostic PrStatusState to Azure DevOps GitStatusState.
 */
function mapToAzDoStatusState(status: PrStatusState): gi.GitStatusState {
    switch (status) {
        case PrStatusState.Pending:
            return gi.GitStatusState.Pending;
        case PrStatusState.Succeeded:
            return gi.GitStatusState.Succeeded;
        case PrStatusState.Failed:
            return gi.GitStatusState.Failed;
        case PrStatusState.Error:
            return gi.GitStatusState.Error;
        default:
            return gi.GitStatusState.NotSet;
    }
}

/**
 * Maps Azure DevOps VersionControlChangeType to provider-agnostic PrChangeType.
 */
function mapFromAzDoChangeType(changeType: gi.VersionControlChangeType): PrChangeType {
    switch (changeType) {
        case gi.VersionControlChangeType.Add:
            return PrChangeType.Add;
        case gi.VersionControlChangeType.Edit:
            return PrChangeType.Edit;
        case gi.VersionControlChangeType.Delete:
            return PrChangeType.Delete;
        default:
            return PrChangeType.None;
    }
}

/**
 * Maps provider-agnostic PrThreadStatus to Azure DevOps CommentThreadStatus.
 */
function mapToAzDoThreadStatus(status: PrThreadStatus): gi.CommentThreadStatus {
    switch (status) {
        case PrThreadStatus.Active:
            return gi.CommentThreadStatus.Active;
        case PrThreadStatus.Closed:
            return gi.CommentThreadStatus.Closed;
        case PrThreadStatus.Resolved:
            return gi.CommentThreadStatus.Fixed;
        case PrThreadStatus.ByDesign:
            return gi.CommentThreadStatus.ByDesign;
        case PrThreadStatus.WonTFix:
            return gi.CommentThreadStatus.WontFix;
        default:
            return gi.CommentThreadStatus.Unknown;
    }
}

/**
 * Maps Azure DevOps CommentThreadStatus to provider-agnostic PrThreadStatus.
 */
function mapFromAzDoThreadStatus(status: gi.CommentThreadStatus): PrThreadStatus {
    switch (status) {
        case gi.CommentThreadStatus.Active:
            return PrThreadStatus.Active;
        case gi.CommentThreadStatus.Closed:
            return PrThreadStatus.Closed;
        case gi.CommentThreadStatus.Fixed:
            return PrThreadStatus.Resolved;
        case gi.CommentThreadStatus.ByDesign:
            return PrThreadStatus.ByDesign;
        case gi.CommentThreadStatus.WontFix:
            return PrThreadStatus.WonTFix;
        default:
            return PrThreadStatus.Active;
    }
}

/**
 * Azure DevOps implementation of the IGitProvider interface.
 * Wraps the Azure DevOps Git API to provide pull request operations.
 */
export class AzureDevOpsGitProvider implements IGitProvider {
    constructor(private gitApi: IGitApi, private settings: Settings) {}

    getType(): GitProviderType {
        return GitProviderType.AzureDevOps;
    }

    async getPullRequestChanges(): Promise<PrFileChange[]> {
        const pr = await this.gitApi.getPullRequestById(
            this.settings.Environment.pullRequestId,
            this.settings.Environment.projectId
        );
        let sourceRefName = pr.sourceRefName?.replace('refs/heads/', '');
        let targetRefName = pr.targetRefName?.replace('refs/heads/', '');

        console.log(`Checking for file changes between ${sourceRefName} and ${targetRefName}`);

        const token = this.settings.Parameters.token;
        const encodedToken = Buffer.from(`:${token}`).toString('base64');

        const url = `${this.settings.Environment.orgUrl}${this.settings.Environment.projectId}/` +
            `_apis/git/repositories/${this.settings.Environment.repoId}/diffs/commits` +
            `?api-version=4.1&baseVersion=${targetRefName}&targetVersion=${sourceRefName}` +
            `&targetVersionType=branch&baseVersionType=branch&diffCommonCommit=true&inlineChangedLines=true`;
        console.log(`Fetching ${url}`);
        const response = await fetch(url, {
            headers: {
                'Authorization': `Basic ${encodedToken}`
            }
        });

        let commitDiffs: gi.GitCommitDiffs;
        try {
            commitDiffs = (await response.json()) as gi.GitCommitDiffs;
        } catch (error) {
            console.error("Error parsing JSON response:", error);
            return [];
        }

        const changes = commitDiffs?.changes || [];
        const result: PrFileChange[] = [];

        for (const change of changes) {
            if (change.item?.path === undefined) {
                console.warn("Warning: File path is undefined for commit id " + change.item?.commitId);
                continue;
            }

            let lineChanges: number[] = [];
            const extendedChange = change as any;
            if (extendedChange.changes && Array.isArray(extendedChange.changes)) {
                for (const fileChange of extendedChange.changes) {
                    if (fileChange.addedLines && Array.isArray(fileChange.addedLines)) {
                        fileChange.addedLines.forEach((line: any) => {
                            if (line && line.lineNumber > 0) {
                                lineChanges.push(line.lineNumber);
                            }
                        });
                    }
                    if (fileChange.removedLines && Array.isArray(fileChange.removedLines)) {
                        fileChange.removedLines.forEach((line: any) => {
                            if (line && line.lineNumber > 0) {
                                lineChanges.push(line.lineNumber);
                            }
                        });
                    }
                }
            }

            result.push({
                filePath: change.item.path,
                commitId: change.item.commitId || '',
                changeType: mapFromAzDoChangeType(change.changeType!),
                lineChanges: lineChanges
            });
        }

        return result;
    }

    async getThreads(): Promise<PrCommentThread[]> {
        const azDoThreads = await this.gitApi.getThreads(
            this.settings.Environment.repoId,
            this.settings.Environment.pullRequestId,
            this.settings.Environment.projectId
        );

        return azDoThreads.map(thread => this.mapFromAzDoThread(thread));
    }

    async createThread(thread: PrCommentThread): Promise<PrCommentThread> {
        const azDoThread: GitPullRequestCommentThread = {
            comments: thread.comments.map(c => ({
                content: c.content,
                commentType: gi.CommentType.Text
            })),
            status: mapToAzDoThreadStatus(thread.status),
            threadContext: thread.filePath ? {
                filePath: thread.filePath,
                rightFileStart: thread.lineStart ? {
                    line: thread.lineStart.line,
                    offset: thread.lineStart.offset
                } : undefined,
                rightFileEnd: thread.lineEnd ? {
                    line: thread.lineEnd.line,
                    offset: thread.lineEnd.offset
                } : undefined
            } : undefined
        };

        const result = await this.gitApi.createThread(
            azDoThread,
            this.settings.Environment.repoId,
            this.settings.Environment.pullRequestId,
            this.settings.Environment.projectId
        );

        return this.mapFromAzDoThread(result);
    }

    async updateThread(threadId: string, status: PrThreadStatus): Promise<void> {
        const azDoThread: GitPullRequestCommentThread = {
            status: mapToAzDoThreadStatus(status)
        };

        await this.gitApi.updateThread(
            azDoThread,
            this.settings.Environment.repoId,
            this.settings.Environment.pullRequestId,
            parseInt(threadId, 10),
            this.settings.Environment.projectId
        );
    }

    async updatePullRequestStatus(
        status: PrStatusState,
        description: string,
        context: PrStatusContext
    ): Promise<void> {
        const iterationId = await this.getLastPullRequestIteration();

        const prStatus: gi.GitPullRequestStatus = {
            context: {
                name: context.name,
                genre: context.genre || 'formatting'
            },
            state: mapToAzDoStatusState(status),
            description: description,
            iterationId: iterationId
        };

        await this.gitApi.createPullRequestStatus(
            prStatus,
            this.settings.Environment.repoId,
            this.settings.Environment.pullRequestId
        );
    }

    private async getLastPullRequestIteration(): Promise<number> {
        const pullRequestIterations = await this.gitApi.getPullRequestIterations(
            this.settings.Environment.repoId,
            this.settings.Environment.pullRequestId,
            this.settings.Environment.projectId,
            true
        );

        const lastIteration = pullRequestIterations.pop();
        if (!lastIteration?.id) {
            throw new Error("Last PullRequest Iteration ID not set");
        }
        return lastIteration.id;
    }

    private mapFromAzDoThread(thread: gi.GitPullRequestCommentThread): PrCommentThread {
        return {
            id: thread.id?.toString(),
            comments: (thread.comments || []).map(c => ({
                id: c.id?.toString(),
                content: c.content || '',
                author: c.author?.displayName,
                createdDate: c.publishedDate
            })),
            status: mapFromAzDoThreadStatus(thread.status || gi.CommentThreadStatus.Unknown),
            filePath: thread.threadContext?.filePath,
            lineStart: thread.threadContext?.rightFileStart ? {
                filePath: thread.threadContext.filePath || '',
                line: thread.threadContext.rightFileStart.line || 0,
                offset: thread.threadContext.rightFileStart.offset || 0
            } : undefined,
            lineEnd: thread.threadContext?.rightFileEnd ? {
                filePath: thread.threadContext.filePath || '',
                line: thread.threadContext.rightFileEnd.line || 0,
                offset: thread.threadContext.rightFileEnd.offset || 0
            } : undefined
        };
    }
}

/**
 * Factory function to create an AzureDevOpsGitProvider instance.
 */
export async function getAzureDevOpsGitProvider(settings: Settings): Promise<AzureDevOpsGitProvider> {
    return new AzureDevOpsGitProvider(await BaseGitApiService.getGitApi(), settings);
}
