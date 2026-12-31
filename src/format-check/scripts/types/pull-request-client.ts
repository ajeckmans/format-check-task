import * as gi from "azure-devops-node-api/interfaces/GitInterfaces";

/**
 * The pull request operations the format check needs, independent of where the repository is hosted.
 */
export interface PullRequestClient {
    updatePullRequestStatus(status: gi.GitStatusState, getStatusDescription: (status: gi.GitStatusState) => string): Promise<void>;

    getPullRequestChanges(): Promise<gi.GitChange[]>;

    getThreads(): Promise<gi.GitPullRequestCommentThread[]>;

    updateThread(commentThread: gi.GitPullRequestCommentThread, existingThreadId: number): Promise<gi.GitPullRequestCommentThread>;

    createThread(thread: gi.GitPullRequestCommentThread): Promise<gi.GitPullRequestCommentThread>;
}
