import { getGitProvider } from './git-provider-factory';
import { Settings } from '../types/settings';
import { GitProviderType } from '../types/git-provider';
import { GitHubGitProvider } from './github-git-provider';
import { BaseGitApiService } from './base-git-api-service';
import { describe, it, expect, beforeEach } from '@jest/globals';
import { randomUUID } from 'crypto';

jest.mock('node-fetch', () => jest.fn());
jest.mock('./base-git-api-service');

describe('git-provider-factory', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('getGitProvider', () => {
        it('should return GitHubGitProvider for GitHub provider type', async () => {
            const settings: Settings = {
                Environment: {
                    providerType: GitProviderType.GitHub,
                    orgUrl: 'https://dev.azure.com/mock/',
                    repoId: 'owner/repo',
                    projectId: 'mockProjectId',
                    pullRequestId: 1,
                    token: 'mockToken',
                    sourcesDirectory: '/src',
                    pullRequestSourceCommit: randomUUID(),
                    pullRequestTargetBranch: 'refs/heads/main',
                    gitHubOwner: 'owner',
                    gitHubRepo: 'repo',
                    gitHubApiUrl: 'https://api.github.com'
                },
                Parameters: {
                    solutionPath: 'mockSolutionPath',
                    includePath: undefined,
                    excludePath: undefined,
                    statusCheck: false,
                    failOnFormattingErrors: true,
                    statusCheckContext: undefined,
                    scopeToPullRequest: false,
                    token: 'mockToken'
                }
            };

            const result = await getGitProvider(settings);
            expect(result).toBeInstanceOf(GitHubGitProvider);
            expect(result.getType()).toBe(GitProviderType.GitHub);
            expect(BaseGitApiService.init).not.toHaveBeenCalled();
        });

        it('should call BaseGitApiService.init for Azure DevOps provider type', async () => {
            const settings: Settings = {
                Environment: {
                    providerType: GitProviderType.AzureDevOps,
                    orgUrl: 'https://dev.azure.com/mock/',
                    repoId: 'mockRepoId',
                    projectId: 'mockProjectId',
                    pullRequestId: 1,
                    token: 'mockToken',
                    sourcesDirectory: '/src',
                    pullRequestSourceCommit: randomUUID(),
                    pullRequestTargetBranch: 'refs/heads/main'
                },
                Parameters: {
                    solutionPath: 'mockSolutionPath',
                    includePath: undefined,
                    excludePath: undefined,
                    statusCheck: false,
                    failOnFormattingErrors: true,
                    statusCheckContext: undefined,
                    scopeToPullRequest: false,
                    token: 'mockToken'
                }
            };

            const mockInit = BaseGitApiService.init as unknown as jest.MockedFunction<typeof BaseGitApiService.init>;
            const mockGetGitApi = BaseGitApiService.getGitApi as unknown as jest.MockedFunction<typeof BaseGitApiService.getGitApi>;
            mockInit.mockResolvedValue(undefined);
            mockGetGitApi.mockResolvedValue({} as any);

            await getGitProvider(settings);
            expect(BaseGitApiService.init).toHaveBeenCalledWith(settings);
        });
    });
});
