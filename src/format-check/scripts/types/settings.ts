import {Environment} from "./environment";
import {Parameters} from "./parameters";
import {GitProviderType} from "./git-provider";


/**
 * @class Settings
 * This class represents the combination of environment data and project parameters.
 *
 * @property {Environment} Environment - Holds data related to the project's running environment.
 * @property {Parameters} Parameters - A special class encapsulating various project related settings and preferences.
 */
export interface Settings {
    Environment: Environment;
    Parameters: Parameters;
}

/**
 * Detects the Git provider type based on environment variables.
 * Azure DevOps sets BUILD_REPOSITORY_PROVIDER to "GitHub" when the repository is hosted on GitHub.
 *
 * @returns {GitProviderType} The detected Git provider type.
 */
const detectGitProviderType = (): GitProviderType => {
    const provider = process.env.BUILD_REPOSITORY_PROVIDER?.toLowerCase();
    
    if (provider === 'github' || provider === 'githubenterprise') {
        console.log("Detected GitHub repository provider.");
        return GitProviderType.GitHub;
    }
    
    // Check for GitHub-specific environment variables as fallback
    if (process.env.GITHUB_REPOSITORY || process.env.BUILD_REPOSITORY_NAME?.includes('/')) {
        console.log("Detected GitHub repository from environment variables.");
        return GitProviderType.GitHub;
    }
    
    console.log("Detected Azure DevOps repository provider.");
    return GitProviderType.AzureDevOps;
};

/**
 * Parses the GitHub repository owner and name from various environment variables.
 *
 * @returns {{owner: string, repo: string}} The parsed owner and repository name.
 */
const parseGitHubRepository = (): { owner: string; repo: string } => {
    // Try BUILD_REPOSITORY_NAME first (format: owner/repo for GitHub)
    const repoName = process.env.BUILD_REPOSITORY_NAME || process.env.GITHUB_REPOSITORY || '';
    
    const parts = repoName.split('/');
    if (parts.length >= 2) {
        return {
            owner: parts[0],
            repo: parts.slice(1).join('/')
        };
    }
    
    throw new Error(`Unable to parse GitHub repository from BUILD_REPOSITORY_NAME or GITHUB_REPOSITORY: ${repoName}`);
};

/**
 * Returns an object of type `Settings` populated from environment variables.
 *
 * @function getSettings
 * @returns {Settings} - An object that holds various environmental variables and parameters.
 *
 * @throws {Error} Will exit the process if `SYSTEM_PULLREQUEST_PULLREQUESTID` or `SolutionPath` is not set.
 */
export const getSettings = (): Settings => {
    const pullRequestId = parseInt(process.env.SYSTEM_PULLREQUEST_PULLREQUESTID!, 10);

    if (!pullRequestId) {
        console.log("Not a PR build. Skipping.");
        process.exit(0);
    }

    const providerType = detectGitProviderType();
    
    let environment: Environment;
    
    if (providerType === GitProviderType.GitHub) {
        const { owner, repo } = parseGitHubRepository();
        
        environment = {
            providerType: providerType,
            orgUrl: process.env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI || 'https://dev.azure.com/',
            repoId: process.env.BUILD_REPOSITORY_ID || `${owner}/${repo}`,
            projectId: process.env.SYSTEM_TEAMPROJECTID || '',
            pullRequestId: pullRequestId,
            token: process.env.SYSTEM_ACCESSTOKEN!,
            sourcesDirectory: process.env.BUILD_SOURCESDIRECTORY || (() => {
                throw new Error("BUILD_SOURCESDIRECTORY is not set.");
            })(),
            pullRequestSourceCommit: process.env.SYSTEM_PULLREQUEST_SOURCECOMMITID || (() => {
                throw new Error("SYSTEM_PULLREQUEST_SOURCECOMMITID is not set.");
            })(),
            pullRequestTargetBranch: process.env.SYSTEM_PULLREQUEST_TARGETBRANCH || (() => {
                throw new Error("SYSTEM_PULLREQUEST_TARGETBRANCH is not set.");
            })(),
            gitHubOwner: owner,
            gitHubRepo: repo,
            gitHubApiUrl: process.env.GITHUB_API_URL || 'https://api.github.com'
        };
    } else {
        environment = {
            providerType: providerType,
            orgUrl: process.env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI || (() => {
                throw new Error("SYSTEM_TEAMFOUNDATIONCOLLECTIONURI is not set.");
            })(),
            repoId: process.env.BUILD_REPOSITORY_ID || (() => {
                throw new Error("BUILD_REPOSITORY_ID is not set.");
            })(),
            projectId: process.env.SYSTEM_TEAMPROJECTID || (() => {
                throw new Error("SYSTEM_TEAMPROJECTID is not set.");
            })(),
            pullRequestId: pullRequestId,
            token: process.env.SYSTEM_ACCESSTOKEN!,
            sourcesDirectory: process.env.BUILD_SOURCESDIRECTORY || (() => {
                throw new Error("BUILD_SOURCESDIRECTORY is not set.");
            })(),
            pullRequestSourceCommit: process.env.SYSTEM_PULLREQUEST_SOURCECOMMITID || (() => {
                throw new Error("SYSTEM_PULLREQUEST_SOURCECOMMITID is not set.");
            })(),
            pullRequestTargetBranch: process.env.SYSTEM_PULLREQUEST_TARGETBRANCH || (() => {
                throw new Error("SYSTEM_PULLREQUEST_TARGETBRANCH is not set.");
            })()
        };
    }

    const settings: Settings = {
        Environment: environment,
        Parameters: {
            solutionPath: process.env.INPUT_SOLUTIONPATH!,
            includePath: process.env.INPUT_INCLUDEPATH,
            excludePath: process.env.INPUT_EXCLUDEPATH,
            statusCheck: process.env.INPUT_STATUSCHECK === 'true',
            failOnFormattingErrors: process.env.INPUT_FAILONFORMATTINGERRORS === 'true',
            statusCheckContext:
                process.env.INPUT_STATUSCHECKNAME && process.env.INPUT_STATUSCHECKGENRE ? {
                    name: process.env.INPUT_STATUSCHECKNAME,
                    genre: process.env.INPUT_STATUSCHECKGENRE,
                } : undefined,
            scopeToPullRequest: process.env.INPUT_SCOPETOPULLREQUEST === 'true',
            token: process.env.INPUT_PAT || process.env.SYSTEM_ACCESSTOKEN || (() => {
                throw new Error("Token is not set.");
            })()
        }
    };

    console.log('task input parameters:');
    console.log(`Solution Path: ${settings.Parameters.solutionPath}`);
    console.log(`Include Path: ${settings.Parameters.includePath}`);
    console.log(`Exclude Path: ${settings.Parameters.excludePath}`);
    console.log(`Status Check: ${settings.Parameters.statusCheck}`);
    console.log(`Fail On Formatting Errors: ${settings.Parameters.failOnFormattingErrors}`);
    console.log(`Status Check Name: ${settings.Parameters.statusCheckContext?.name}`);
    console.log(`Status Check Genre: ${settings.Parameters.statusCheckContext?.genre}`);
    console.log(`Scope To Pull Request: ${settings.Parameters.scopeToPullRequest}`);

    console.log(`Provider Type: ${settings.Environment.providerType}`);
    console.log(`OrgUrl: ${settings.Environment.orgUrl}`);
    console.log(`RepoId: ${settings.Environment.repoId}`);
    console.log(`ProjectId: ${settings.Environment.projectId}`);
    console.log(`PullRequestId: ${settings.Environment.pullRequestId}`);
    console.log(`Sources Directory: ${settings.Environment.sourcesDirectory}`);
    
    if (settings.Environment.providerType === GitProviderType.GitHub) {
        console.log(`GitHub Owner: ${settings.Environment.gitHubOwner}`);
        console.log(`GitHub Repo: ${settings.Environment.gitHubRepo}`);
    }

    if (!settings.Parameters.solutionPath?.trim()) {
        console.error("SolutionPath is not set.");
        process.exit(1);
    }

    return settings;
};
