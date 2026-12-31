/**
* Environment class parameters.
* @property {string | undefined} orgUrl - The organization URL.
* @property {string | undefined} repoId - The repository ID.
* @property {string | undefined} projectId - The project ID.
* @property {number | undefined} pullRequestId - The pull request ID.
* @property {number | undefined} gitHubPullRequestNumber - The pull request number, only set when the repository is hosted on GitHub.
* @property {string | undefined} token - The access token used for authentication. 
*/
export class Environment {
    orgUrl!: string;
    repoId!: string;
    projectId!: string;
    pullRequestId!: number;
    gitHubPullRequestNumber?: number;
    token?: string;
    sourcesDirectory!: string;
    pullRequestSourceCommit!: string;
    pullRequestTargetBranch!: string;
}
