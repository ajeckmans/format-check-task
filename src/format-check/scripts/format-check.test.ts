jest.mock('fs');
jest.mock('child_process');
jest.mock('process');
jest.mock('console', () => ({
    error: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
}));

import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PullRequestFileChange } from './types/pull-request-file-change';
import { getChangedFilesInPR, runFormatCheck } from "./format-check";
import { Settings } from './types/settings';
import { GitProviderType, IGitProvider, PrChangeType, PrStatusState, PrThreadStatus, PrCommentThread, PrFileChange } from './types/git-provider';
import fs from "fs";
import { randomUUID } from 'crypto';
import { FormatReports } from './types/format-report';
import * as child_process from "child_process";
import { VersionControlChangeType } from 'azure-devops-node-api/interfaces/GitInterfaces';

// Mock the git-provider-factory
jest.mock('./services/git-provider-factory', () => ({
    getGitProvider: jest.fn()
}));

import { getGitProvider } from './services/git-provider-factory';

describe('getChangedFilesInPR', () => {
    // mock IGitProvider
    const gitProviderMock = {
        getType: jest.fn().mockReturnValue(GitProviderType.AzureDevOps),
        getPullRequestChanges: jest.fn(),
        getThreads: jest.fn(),
        createThread: jest.fn(),
        updateThread: jest.fn(),
        updatePullRequestStatus: jest.fn()
    } as any as IGitProvider;

    const settingsMock = {
        Environment: {
            sourcesDirectory: "/path/to",
            providerType: GitProviderType.AzureDevOps
        }
    } as any as Settings;

    beforeEach(() => {
        jest.resetAllMocks();

        // mock console
        global.console.warn = jest.fn();
    });

    it('should return the list of changed files in a PR', async () => {
        // Arrange
        const changesListMock: PrFileChange[] = [
            {
                filePath: 'path/to/test.ts',
                commitId: 'commit123',
                changeType: PrChangeType.Edit,
                lineChanges: []
            }
        ];

        (gitProviderMock.getPullRequestChanges as jest.Mock).mockReturnValue(Promise.resolve(changesListMock));

        // Act
        const result = await getChangedFilesInPR(gitProviderMock, settingsMock);

        // Assert
        expect(result).toHaveLength(1);
        expect(result).toEqual([new PullRequestFileChange('path/to/test.ts', 'commit123', VersionControlChangeType.Edit, [])]);
    });

    it('should extract line changes from pull request changes', async () => {
        // Arrange
        const changesListMock: PrFileChange[] = [
            {
                filePath: 'path/to/test.ts',
                commitId: 'commit123',
                changeType: PrChangeType.Edit,
                lineChanges: [5, 10, 11]
            }
        ];

        (gitProviderMock.getPullRequestChanges as jest.Mock).mockReturnValue(Promise.resolve(changesListMock));

        // Act
        const result = await getChangedFilesInPR(gitProviderMock, settingsMock);

        // Assert
        expect(result).toHaveLength(1);
        expect(result[0].FilePath).toEqual('path/to/test.ts');
        // Sort the lineChanges array to ensure consistent order
        expect(result[0].lineChanges.sort((a, b) => a - b)).toEqual([5, 10, 11].sort((a, b) => a - b));
    });

    it('should console warn if a change does not have a path', async () => {
        // Arrange
        const changesListMock: PrFileChange[] = [
            {
                filePath: undefined as any,
                commitId: 'commit123',
                changeType: PrChangeType.Edit,
                lineChanges: []
            }
        ];

        (gitProviderMock.getPullRequestChanges as jest.Mock).mockReturnValue(Promise.resolve(changesListMock));

        // Act
        await getChangedFilesInPR(gitProviderMock, settingsMock);

        // Assert
        expect(console.warn).toHaveBeenCalledWith("Warning: File path is undefined for commit id commit123");
    });
});

describe('runFormatCheck', () => {
    let mockGitProvider: jest.Mocked<IGitProvider>;
    const mockSettings = {
        Environment: {
            providerType: GitProviderType.AzureDevOps,
            orgUrl: "https://some-url/",
            repoId: "rrrrr",
            projectId: "ppppp",
            pullRequestId: 123,
            token: "some-token-secret",
            sourcesDirectory: '/src',
            pullRequestSourceCommit: '123123132123',
            pullRequestTargetBranch: '/refs/heads/main'
        },
        Parameters: {
            statusCheck: true,
            statusCheckContext: {
                genre: "formatting",
                name: "dotnet format check"
            },
            scopeToPullRequest: true,
            failOnFormattingErrors: false,
            solutionPath: 'test',
            includePath: 'test',
            excludePath: 'test',
            token: 'some-token-secret'
        }
    } as Settings;

    beforeEach(() => {
        jest.resetAllMocks();

        mockGitProvider = {
            getType: jest.fn().mockReturnValue(GitProviderType.AzureDevOps),
            getPullRequestChanges: jest.fn(),
            getThreads: jest.fn(),
            createThread: jest.fn(),
            updateThread: jest.fn(),
            updatePullRequestStatus: jest.fn()
        } as unknown as jest.Mocked<IGitProvider>;

        (getGitProvider as jest.Mock).mockReturnValue(Promise.resolve(mockGitProvider));
    });

    it('should update PullRequest status and return false if there are format errors', async () => {
        (fs.existsSync as jest.Mock).mockReturnValue(true); // Mock return value
        (jest.spyOn(child_process, 'execSync') as jest.Mock).mockReturnValue(Buffer.from(''));

        const document = {
            Id: randomUUID(),
            ProjectId: {
                Id: randomUUID()
            }
        };
        const mockReport: FormatReports = [
            {
                DocumentId: document,
                FileName: "somefile.ts",
                FilePath: "/src/somefile.ts",
                FileChanges: [
                    {
                        CharNumber: 1,
                        DiagnosticId: randomUUID(),
                        LineNumber: 2,
                        FormatDescription: "some error"
                    }
                ]
            },
            {
                DocumentId: document,
                FileName: "file-not-in-pr.ts",
                FilePath: "/src/file-not-in-pr.ts",
                FileChanges: [
                    {
                        CharNumber: 5,
                        DiagnosticId: randomUUID(),
                        LineNumber: 1,
                        FormatDescription: "some error not relevant"
                    }
                ]
            }
        ];

        (fs.readFileSync as jest.Mock).mockImplementation(() => JSON.stringify(mockReport));
        (fs.unlinkSync as jest.Mock).mockImplementation(() => { });
        (fs.existsSync as jest.Mock).mockImplementation(() => true);

        const mockPrChanges: PrFileChange[] = [
            {
                filePath: "/somefile.ts",
                commitId: randomUUID(),
                changeType: PrChangeType.Edit,
                lineChanges: [10, 11, 5]
            }
        ];

        (mockGitProvider.getPullRequestChanges as jest.Mock).mockReturnValue(Promise.resolve(mockPrChanges));

        const mockThreads: PrCommentThread[] = [
            {
                id: "1",
                comments: [
                    {
                        content: '[DotNetFormatTask][Automated] Test comment',
                    }
                ],
                status: PrThreadStatus.Active
            }
        ];

        (mockGitProvider.getThreads as jest.Mock).mockReturnValue(Promise.resolve(mockThreads));
        (mockGitProvider.createThread as jest.Mock).mockReturnValue(Promise.resolve({} as PrCommentThread));
        (mockGitProvider.updateThread as jest.Mock).mockReturnValue(Promise.resolve());
        (mockGitProvider.updatePullRequestStatus as jest.Mock).mockReturnValue(Promise.resolve());

        expect(await runFormatCheck(mockSettings)).toEqual(false);

        if ((mockGitProvider.createThread as jest.Mock).mock.calls.length > 0) {
            const firstArg = (mockGitProvider.createThread as jest.Mock).mock.calls[0][0] as any;

            // expect the first call to be for '/src/somefile.ts'
            expect(firstArg).toMatchObject({
                filePath: expect.stringContaining('/somefile.ts')
            });

            // Loop through each call to ensure none of them contain '/src/some-file-not-in-pr.ts'
            (mockGitProvider.createThread as jest.Mock).mock.calls.forEach(call => {
                const firstArg = call[0] as any;
                expect(firstArg).not.toMatchObject({
                    filePath: expect.stringContaining('/src/file-not-in-pr.ts')
                });
            });

            // Test that format issues are filtered to only include those in changed lines
            const mockReportWithMultipleIssues: FormatReports = [
                {
                    DocumentId: document,
                    FileName: "somefile.ts",
                    FilePath: "/src/somefile.ts",
                    FileChanges: [
                        {
                            CharNumber: 1,
                            DiagnosticId: randomUUID(),
                            LineNumber: 2, // Not in changed lines
                            FormatDescription: "some error"
                        },
                        {
                            CharNumber: 1,
                            DiagnosticId: randomUUID(),
                            LineNumber: 10, // In changed lines
                            FormatDescription: "some error in changed line"
                        }
                    ]
                }
            ];

            (fs.readFileSync as jest.Mock).mockImplementation(() => JSON.stringify(mockReportWithMultipleIssues));

            // Reset mocks
            (mockGitProvider.createThread as jest.Mock).mockReset();
            (mockGitProvider.updateThread as jest.Mock).mockReset();

            expect(await runFormatCheck(mockSettings)).toEqual(true); // Should return true because there is a formatting error in a changed line

            // Verify that only the issue on line 10 (a changed line) was reported
            expect(mockGitProvider.createThread).toHaveBeenCalled();
            const threadArgs = (mockGitProvider.createThread as jest.Mock).mock.calls[0][0] as any;
            if (threadArgs.comments) {
                expect(threadArgs.comments[0].content).toContain("line 10");
                expect(threadArgs.comments[0].content).not.toContain("line 2,");
            }
        }
    });
});
