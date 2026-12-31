import { Settings } from "../types/settings";
import { IGitProvider, GitProviderType } from "../types/git-provider";
import { getAzureDevOpsGitProvider } from "./azure-devops-git-provider";
import { getGitHubGitProvider } from "./github-git-provider";
import { BaseGitApiService } from "./base-git-api-service";

/**
 * Factory function that returns the appropriate Git provider based on the settings.
 * Detects whether to use Azure DevOps or GitHub provider from the environment.
 *
 * @param {Settings} settings - The settings containing environment and parameter information.
 * @returns {Promise<IGitProvider>} A promise that resolves to the appropriate Git provider instance.
 */
export async function getGitProvider(settings: Settings): Promise<IGitProvider> {
    if (settings.Environment.providerType === GitProviderType.GitHub) {
        console.log("Initializing GitHub Git provider.");
        return await getGitHubGitProvider(settings);
    } else {
        console.log("Initializing Azure DevOps Git provider.");
        await BaseGitApiService.init(settings);
        return await getAzureDevOpsGitProvider(settings);
    }
}
