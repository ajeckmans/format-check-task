import fetch from 'node-fetch';
jest.mock('node-fetch', () => jest.fn());

import * as gi from 'azure-devops-node-api/interfaces/GitInterfaces';
import {beforeEach, describe, expect, it} from '@jest/globals';
import {GitHubPullRequestService, parsePatch} from './github-pull-request-service';
import {getPullRequestService} from './pull-request-service';
import {getChangedFilesInPR, updatePullRequestThreads} from '../format-check';
import {Settings} from '../types/settings';

const api = 'https://api.github.com/repos/some-org/some-repo';
const patch = '@@ -1,3 +1,4 @@\n line1\n-old\n+new\n+added\n line3\n\\ No newline at end of file';

type Route = { status?: number, body?: unknown };

describe('GitHubPullRequestService', () => {
    const fetchMock = fetch as unknown as jest.Mock;
    let routes: Record<string, Route>;
    let settings: Settings;
    let service: GitHubPullRequestService;

    const calls = (method: string) => fetchMock.mock.calls
        .filter(([, init]) => init.method === method)
        .map(([url, init]) => ({url, body: init.body && JSON.parse(init.body)}));

    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        routes = {
            [`GET ${api}/pulls/42/files?per_page=100&page=1`]: {
                body: [
                    {filename: 'src/a.cs', status: 'modified', patch},
                    {filename: 'src/gone.cs', status: 'removed', patch: '@@ -1 +0,0 @@\n-x'},
                ]
            },
            [`GET ${api}/pulls/42/comments?per_page=100&page=1`]: {body: []},
            [`POST ${api}/pulls/42/comments`]: {status: 201, body: {id: 1}},
            [`POST ${api}/statuses/headsha`]: {status: 201, body: {}},
        };
        fetchMock.mockReset();
        fetchMock.mockImplementation(async (url: any, init: any) => {
            const route = routes[`${init.method} ${url}`];
            if (!route) throw new Error(`Unexpected request: ${init.method} ${url}`);
            const status = route.status ?? 200;
            return {
                ok: status < 400, status,
                json: async () => route.body,
                text: async () => JSON.stringify(route.body)
            };
        });
        settings = {
            Environment: {
                orgUrl: 'https://dev.azure.com/org/',
                repoId: 'some-org/some-repo',
                projectId: 'project',
                pullRequestId: 6161070263,
                gitHubPullRequestNumber: 42,
                sourcesDirectory: 'D:\\a\\_work\\1\\s',
                pullRequestSourceCommit: 'headsha',
                pullRequestTargetBranch: 'main'
            },
            Parameters: {
                solutionPath: 'a.sln', includePath: undefined, excludePath: undefined,
                statusCheck: true, failOnFormattingErrors: false, scopeToPullRequest: true,
                statusCheckContext: {genre: 'formatting', name: 'format check'},
                token: 'gh-token'
            }
        };
        service = new GitHubPullRequestService(settings);
    });

    it('is selected for GitHub repositories without initialising the Azure DevOps API', async () => {
        expect(await getPullRequestService(settings)).toBeInstanceOf(GitHubPullRequestService);
    });

    it.each([
        [gi.GitStatusState.Pending, 'pending'],
        [gi.GitStatusState.Succeeded, 'success'],
        [gi.GitStatusState.Failed, 'failure'],
        [gi.GitStatusState.Error, 'error'],
    ])('sets a commit status for state %s', async (state, expected) => {
        await service.updatePullRequestStatus(state, () => 'description');

        expect(calls('POST')).toEqual([{
            url: `${api}/statuses/headsha`,
            body: {state: expected, description: 'description', context: 'formatting/format check'}
        }]);
        expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer gh-token');
    });

    it('maps changed files to rooted paths with added lines', async () => {
        const files = await getChangedFilesInPR(service, settings);

        expect(files).toEqual([
            {FilePath: '/src/a.cs', CommitId: 'headsha', changeType: gi.VersionControlChangeType.Edit, lineChanges: [2, 3]},
            {FilePath: '/src/gone.cs', CommitId: 'headsha', changeType: gi.VersionControlChangeType.Delete, lineChanges: []},
        ]);
    });

    it('follows pagination', async () => {
        routes[`GET ${api}/pulls/42/files?per_page=100&page=1`].body =
            Array.from({length: 100}, (_, i) => ({filename: `${i}.cs`, status: 'added', patch: ''}));
        routes[`GET ${api}/pulls/42/files?per_page=100&page=2`] = {body: [{filename: 'last.cs', status: 'added'}]};

        expect(await service.getPullRequestChanges()).toHaveLength(101);
    });

    const report = (line: number, FilePath = '/src/a.cs') => ({
        FilePath, FileName: 'a.cs', commitId: 'headsha', changeType: gi.VersionControlChangeType.Edit,
        FileChanges: [{LineNumber: line, CharNumber: 5, DiagnosticId: 'WHITESPACE', FormatDescription: 'Fix\nit'}]
    }) as any;
    const contentFor = (line: number) => `[DotNetFormatTask][Automated] WHITESPACE: Fix\nit on line ${line}, position 5`;

    it('creates a review comment for an issue inside the diff', async () => {
        await updatePullRequestThreads(service, [report(2)]);

        expect(calls('POST')).toEqual([{
            url: `${api}/pulls/42/comments`,
            body: {body: contentFor(2), commit_id: 'headsha', path: 'src/a.cs', line: 2, side: 'RIGHT'}
        }]);
    });

    it.each([[99, '/src/a.cs'], [1, '/src/untouched.cs']])(
        'logs a pipeline warning for line %s of %s, which GitHub cannot comment on', async (line, path) => {
            await updatePullRequestThreads(service, [report(line, path)]);

            expect(calls('POST')).toEqual([]);
            expect(console.log).toHaveBeenCalledWith(
                `##vso[task.logissue type=warning;sourcepath=${path.slice(1)};linenumber=${line};columnnumber=5]` +
                contentFor(line).replace('\n', '%0A'));
        });

    it('keeps comments for active issues, deletes resolved ones and leaves other comments alone', async () => {
        routes[`GET ${api}/pulls/42/comments?per_page=100&page=1`].body = [
            {id: 10, body: contentFor(2), path: 'src/a.cs'},
            {id: 11, body: contentFor(3), path: 'src/a.cs'},
            {id: 12, body: 'human comment', path: 'src/a.cs'},
            {id: 13, body: contentFor(3), path: 'src/a.cs', in_reply_to_id: 12},
        ];
        routes[`DELETE ${api}/pulls/comments/11`] = {status: 204};

        await updatePullRequestThreads(service, [report(2)]);

        expect(calls('POST')).toEqual([]);
        expect(calls('DELETE').map(c => c.url)).toEqual([`${api}/pulls/comments/11`]);
    });

    it('reports the GitHub error when a request fails', async () => {
        routes[`POST ${api}/statuses/headsha`] = {status: 403, body: {message: 'Resource not accessible'}};

        await expect(service.updatePullRequestStatus(gi.GitStatusState.Pending, () => ''))
            .rejects.toThrow(/403.*Resource not accessible/);
    });
});

describe('parsePatch', () => {
    it('tracks line numbers over multiple hunks', () => {
        expect(parsePatch('@@ -1 +1,2 @@\n a\n+++b\n@@ -10,2 +11,2 @@ class X\n-c\n+d\n e'))
            .toEqual({added: [2, 11], commentable: [1, 2, 11, 12]});
    });

    it('handles files without a patch', () => {
        expect(parsePatch(undefined)).toEqual({added: [], commentable: []});
    });
});
