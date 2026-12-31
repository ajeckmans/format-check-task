import { GitProviderType } from "./git-provider";

/**
* Environment class parameters.
* @property {GitProviderType} providerType - The type of Git provider (AzureDevOps or GitHub).
* @property {string | undefined} orgUrl - The organization URL.
* @property {string | undefined} repoId - The repository ID.
* @property {string | undefined} projectId - The project ID.
* @property {number | undefined} pullRequestId - The pull request ID.
* @property {string | undefined} token - The access token used for authentication. 
* @property {string | undefined} gitHubOwner - The GitHub repository owner (for GitHub provider).
* @property {string | undefined} gitHubRepo - The GitHub repository name (for GitHub provider).
*/
export class Environment {
    providerType!: GitProviderType;
    orgUrl!: string;
    repoId!: string;
    projectId!: string;
    pullRequestId!: number;
    token?: string;
    sourcesDirectory!: string;
    pullRequestSourceCommit!: string;
    pullRequestTargetBranch!: string;
    gitHubOwner?: string;
    gitHubRepo?: string;
    gitHubApiUrl?: string;
}
