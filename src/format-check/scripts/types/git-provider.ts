/**
 * Enumeration of supported Git provider types.
 */
export enum GitProviderType {
    AzureDevOps = 'AzureDevOps',
    GitHub = 'GitHub'
}

/**
 * Represents the state of a pull request status check.
 */
export enum PrStatusState {
    Pending = 'pending',
    Succeeded = 'success',
    Failed = 'failure',
    Error = 'error'
}

/**
 * Represents the status of a comment thread.
 */
export enum PrThreadStatus {
    Active = 'active',
    Closed = 'closed',
    Resolved = 'resolved',
    ByDesign = 'bydesign',
    WonTFix = 'wontfix'
}

/**
 * Represents the type of change made to a file.
 */
export enum PrChangeType {
    Add = 'add',
    Edit = 'edit',
    Delete = 'delete',
    None = 'none'
}

/**
 * A comment within a pull request thread.
 */
export interface PrComment {
    id?: string;
    content: string;
    author?: string;
    createdDate?: Date;
}

/**
 * Position information for a line-based comment.
 */
export interface PrCommentPosition {
    filePath: string;
    line: number;
    offset: number;
}

/**
 * A comment thread on a pull request.
 */
export interface PrCommentThread {
    id?: string;
    comments: PrComment[];
    status: PrThreadStatus;
    filePath?: string;
    lineStart?: PrCommentPosition;
    lineEnd?: PrCommentPosition;
}

/**
 * Represents a file change within a pull request.
 */
export interface PrFileChange {
    filePath: string;
    commitId: string;
    changeType: PrChangeType;
    lineChanges: number[];
}

/**
 * Context for a pull request status check.
 */
export interface PrStatusContext {
    name: string;
    genre?: string;
}

/**
 * Interface for Git provider implementations.
 * Abstracts operations on pull requests across different Git hosting providers.
 */
export interface IGitProvider {
    /**
     * Returns the type of this Git provider.
     */
    getType(): GitProviderType;

    /**
     * Gets the list of files changed in the pull request.
     */
    getPullRequestChanges(): Promise<PrFileChange[]>;

    /**
     * Gets all comment threads on the pull request.
     */
    getThreads(): Promise<PrCommentThread[]>;

    /**
     * Creates a new comment thread on the pull request.
     */
    createThread(thread: PrCommentThread): Promise<PrCommentThread>;

    /**
     * Updates an existing comment thread (e.g., to close it).
     */
    updateThread(threadId: string, status: PrThreadStatus): Promise<void>;

    /**
     * Updates or creates a status check on the pull request.
     */
    updatePullRequestStatus(
        status: PrStatusState,
        description: string,
        context: PrStatusContext
    ): Promise<void>;
}
