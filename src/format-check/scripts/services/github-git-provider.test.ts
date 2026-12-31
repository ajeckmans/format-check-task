import fetch from 'node-fetch';
import { GitHubGitProvider } from './github-git-provider';
import { Settings } from '../types/settings';
import { GitProviderType, PrStatusState, PrThreadStatus, PrChangeType } from '../types/git-provider';
import { describe, it, expect, beforeEach } from '@jest/globals';

jest.mock('node-fetch', () => jest.fn());

const mockFetch = fetch as any;

describe('GitHubGitProvider', () => {
    let settings: Settings;
    let provider: GitHubGitProvider;

    beforeEach(() => {
        settings = {
            Environment: {
                providerType: GitProviderType.GitHub,
                orgUrl: 'https://dev.azure.com/myorg/',
                repoId: 'myowner/myrepo',
                projectId: 'projectId',
                pullRequestId: 123,
                token: 'mockToken',
                sourcesDirectory: '/src',
                pullRequestSourceCommit: 'abc123def456',
                pullRequestTargetBranch: 'refs/heads/main',
                gitHubOwner: 'myowner',
                gitHubRepo: 'myrepo',
                gitHubApiUrl: 'https://api.github.com'
            },
            Parameters: {
                solutionPath: 'mockSolutionPath',
                includePath: 'mockIncludePath',
                excludePath: 'mockExcludePath',
                statusCheck: true,
                failOnFormattingErrors: false,
                statusCheckContext: {
                    name: 'mockName',
                    genre: 'mockGenre'
                },
                scopeToPullRequest: true,
                token: 'mockToken'
            }
        };

        provider = new GitHubGitProvider(settings);
        jest.clearAllMocks();
    });

    describe('getType', () => {
        it('should return GitHub provider type', () => {
            expect(provider.getType()).toBe(GitProviderType.GitHub);
        });
    });

    describe('getPullRequestChanges', () => {
        it('should fetch and map PR files correctly', async () => {
            const mockFiles = [
                {
                    filename: 'src/file1.ts',
                    status: 'modified',
                    additions: 5,
                    deletions: 2,
                    changes: 7,
                    sha: 'abc123',
                    patch: '@@ -1,3 +1,5 @@\n line1\n+line2\n+line3\n line4\n-line5\n+line6'
                },
                {
                    filename: 'src/file2.ts',
                    status: 'added',
                    additions: 10,
                    deletions: 0,
                    changes: 10,
                    sha: 'def456'
                },
                {
                    filename: 'src/file3.ts',
                    status: 'removed',
                    additions: 0,
                    deletions: 5,
                    changes: 5,
                    sha: 'ghi789'
                }
            ];

            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: async () => mockFiles
            });

            const changes = await provider.getPullRequestChanges();

            expect(changes).toHaveLength(3);
            expect(changes[0].filePath).toBe('src/file1.ts');
            expect(changes[0].changeType).toBe(PrChangeType.Edit);
            expect(changes[0].commitId).toBe('abc123');
            expect(changes[0].lineChanges).toContain(2);
            expect(changes[0].lineChanges).toContain(3);

            expect(changes[1].filePath).toBe('src/file2.ts');
            expect(changes[1].changeType).toBe(PrChangeType.Add);

            expect(changes[2].filePath).toBe('src/file3.ts');
            expect(changes[2].changeType).toBe(PrChangeType.Delete);

            expect(mockFetch).toHaveBeenCalledWith(
                'https://api.github.com/repos/myowner/myrepo/pulls/123/files?per_page=100',
                expect.objectContaining({
                    headers: expect.objectContaining({
                        'Authorization': 'token mockToken'
                    })
                })
            );
        });

        it('should throw error when API request fails', async () => {
            mockFetch.mockResolvedValueOnce({
                ok: false,
                status: 404,
                statusText: 'Not Found'
            });

            await expect(provider.getPullRequestChanges()).rejects.toThrow('Failed to fetch PR files: 404 Not Found');
        });
    });

    describe('getThreads', () => {
        it('should fetch and map review comments and issue comments', async () => {
            const mockReviewComments = [
                {
                    id: 1,
                    body: '[DotNetFormatTask][Automated] Issue on line 5',
                    path: 'src/file1.ts',
                    line: 5,
                    side: 'RIGHT',
                    user: { login: 'bot' },
                    created_at: '2024-01-01T00:00:00Z'
                },
                {
                    id: 2,
                    body: 'Reply to issue',
                    path: 'src/file1.ts',
                    line: 5,
                    side: 'RIGHT',
                    in_reply_to_id: 1,
                    user: { login: 'user' },
                    created_at: '2024-01-01T01:00:00Z'
                }
            ];

            const mockIssueComments = [
                {
                    id: 100,
                    body: '[DotNetFormatTask][Automated] General comment',
                    user: { login: 'bot' },
                    created_at: '2024-01-01T00:00:00Z'
                },
                {
                    id: 101,
                    body: 'Regular comment without preamble',
                    user: { login: 'user' },
                    created_at: '2024-01-01T00:00:00Z'
                }
            ];

            mockFetch
                .mockResolvedValueOnce({
                    ok: true,
                    json: async () => mockReviewComments
                })
                .mockResolvedValueOnce({
                    ok: true,
                    json: async () => mockIssueComments
                });

            const threads = await provider.getThreads();

            // Should have 2 threads: one from review comments, one from issue comments with preamble
            expect(threads).toHaveLength(2);

            // First thread from review comments
            expect(threads[0].id).toBe('1');
            expect(threads[0].filePath).toBe('src/file1.ts');
            expect(threads[0].comments).toHaveLength(2);

            // Second thread from issue comments (only the one with preamble)
            expect(threads[1].id).toBe('100');
            expect(threads[1].comments[0].content).toContain('[DotNetFormatTask][Automated]');
        });

        it('should return empty array when no comments exist', async () => {
            mockFetch
                .mockResolvedValueOnce({
                    ok: true,
                    json: async () => []
                })
                .mockResolvedValueOnce({
                    ok: true,
                    json: async () => []
                });

            const threads = await provider.getThreads();
            expect(threads).toHaveLength(0);
        });
    });

    describe('createThread', () => {
        it('should create a review comment for line-specific threads', async () => {
            const mockResponse = {
                id: 999,
                body: '[DotNetFormatTask][Automated] Test comment',
                path: 'src/file1.ts',
                line: 10,
                user: { login: 'bot' },
                created_at: '2024-01-01T00:00:00Z'
            };

            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: async () => mockResponse
            });

            const thread = await provider.createThread({
                comments: [{ content: '[DotNetFormatTask][Automated] Test comment' }],
                status: PrThreadStatus.Active,
                filePath: 'src/file1.ts',
                lineStart: { filePath: 'src/file1.ts', line: 10, offset: 1 },
                lineEnd: { filePath: 'src/file1.ts', line: 10, offset: 2 }
            });

            expect(thread.id).toBe('999');
            expect(thread.filePath).toBe('src/file1.ts');

            expect(mockFetch).toHaveBeenCalledWith(
                'https://api.github.com/repos/myowner/myrepo/pulls/123/comments',
                expect.objectContaining({
                    method: 'POST',
                    body: JSON.stringify({
                        body: '[DotNetFormatTask][Automated] Test comment',
                        commit_id: 'abc123def456',
                        path: 'src/file1.ts',
                        line: 10,
                        side: 'RIGHT'
                    })
                })
            );
        });

        it('should create an issue comment for general threads', async () => {
            const mockResponse = {
                id: 888,
                body: '[DotNetFormatTask][Automated] General comment',
                user: { login: 'bot' },
                created_at: '2024-01-01T00:00:00Z'
            };

            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: async () => mockResponse
            });

            const thread = await provider.createThread({
                comments: [{ content: '[DotNetFormatTask][Automated] General comment' }],
                status: PrThreadStatus.Active
            });

            expect(thread.id).toBe('888');

            expect(mockFetch).toHaveBeenCalledWith(
                'https://api.github.com/repos/myowner/myrepo/issues/123/comments',
                expect.objectContaining({
                    method: 'POST',
                    body: JSON.stringify({
                        body: '[DotNetFormatTask][Automated] General comment'
                    })
                })
            );
        });

        it('should throw error when creation fails', async () => {
            mockFetch.mockResolvedValueOnce({
                ok: false,
                status: 422,
                statusText: 'Unprocessable Entity',
                text: async () => 'Validation failed'
            });

            await expect(provider.createThread({
                comments: [{ content: 'test' }],
                status: PrThreadStatus.Active,
                filePath: 'src/file1.ts',
                lineStart: { filePath: 'src/file1.ts', line: 10, offset: 1 }
            })).rejects.toThrow('Failed to create PR review comment');
        });
    });

    describe('updateThread', () => {
        it('should add a resolution reply when closing a thread', async () => {
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: async () => ({})
            });

            await provider.updateThread('123', PrThreadStatus.Closed);

            expect(mockFetch).toHaveBeenCalledWith(
                'https://api.github.com/repos/myowner/myrepo/pulls/123/comments/123/replies',
                expect.objectContaining({
                    method: 'POST',
                    body: JSON.stringify({
                        body: '✅ Formatting issue resolved.'
                    })
                })
            );
        });

        it('should handle reply failure gracefully', async () => {
            mockFetch.mockResolvedValueOnce({
                ok: false,
                status: 404,
                statusText: 'Not Found'
            });

            const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

            await provider.updateThread('123', PrThreadStatus.Closed);

            expect(consoleWarnSpy).toHaveBeenCalled();
            consoleWarnSpy.mockRestore();
        });
    });

    describe('updatePullRequestStatus', () => {
        it('should create a commit status', async () => {
            mockFetch.mockResolvedValueOnce({
                ok: true,
                json: async () => ({})
            });

            await provider.updatePullRequestStatus(
                PrStatusState.Succeeded,
                'No formatting errors found',
                { name: 'format-check', genre: 'formatting' }
            );

            expect(mockFetch).toHaveBeenCalledWith(
                'https://api.github.com/repos/myowner/myrepo/statuses/abc123def456',
                expect.objectContaining({
                    method: 'POST',
                    body: JSON.stringify({
                        state: 'success',
                        context: 'formatting/format-check',
                        description: 'No formatting errors found'
                    })
                })
            );
        });

        it('should map status states correctly', async () => {
            const testCases = [
                { input: PrStatusState.Pending, expected: 'pending' },
                { input: PrStatusState.Succeeded, expected: 'success' },
                { input: PrStatusState.Failed, expected: 'failure' },
                { input: PrStatusState.Error, expected: 'error' }
            ];

            for (const testCase of testCases) {
                mockFetch.mockResolvedValueOnce({
                    ok: true,
                    json: async () => ({})
                });

                await provider.updatePullRequestStatus(
                    testCase.input,
                    'test description',
                    { name: 'test' }
                );

                const calls = mockFetch.mock.calls;
                const lastCall = calls[calls.length - 1];
                const callBody = JSON.parse(lastCall[1].body);
                expect(callBody.state).toBe(testCase.expected);
            }
        });

        it('should throw error when status creation fails', async () => {
            mockFetch.mockResolvedValueOnce({
                ok: false,
                status: 403,
                statusText: 'Forbidden',
                text: async () => 'Resource not accessible'
            });

            await expect(provider.updatePullRequestStatus(
                PrStatusState.Failed,
                'test',
                { name: 'test' }
            )).rejects.toThrow('Failed to create commit status');
        });
    });
});
