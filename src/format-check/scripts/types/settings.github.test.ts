import {getSettings} from './settings';
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';

describe('getSettings for GitHub repositories', () => {
    const originalEnv = process.env;

    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        process.env = {
            BUILD_REPOSITORY_PROVIDER: 'GitHub',
            BUILD_REPOSITORY_ID: 'some-org/some-repo',
            BUILD_SOURCESDIRECTORY: '/src',
            SYSTEM_PULLREQUEST_PULLREQUESTID: '6161070263',
            SYSTEM_PULLREQUEST_PULLREQUESTNUMBER: '42',
            SYSTEM_PULLREQUEST_SOURCECOMMITID: 'headsha',
            SYSTEM_PULLREQUEST_TARGETBRANCH: 'main',
            SYSTEM_TEAMPROJECTID: 'project',
            SYSTEM_TEAMFOUNDATIONCOLLECTIONURI: 'uri',
            SYSTEM_ACCESSTOKEN: 'ado-token',
            INPUT_SOLUTIONPATH: 'a.sln',
            INPUT_GITHUBCONNECTION: 'conn-id',
        };
    });

    afterEach(() => {
        process.env = originalEnv;
        jest.restoreAllMocks();
    });

    it.each([
        ['PersonalAccessToken', 'accessToken'],
        ['OAuth', 'AccessToken'],
        ['Token', 'AccessToken'],
    ])('uses the pull request number and the %s service connection token', (scheme, parameter) => {
        process.env['ENDPOINT_AUTH_conn-id'] = JSON.stringify({scheme, parameters: {[parameter]: 'gh-token'}});

        const settings = getSettings();

        expect(settings.Environment.gitHubPullRequestNumber).toBe(42);
        expect(settings.Parameters.token).toBe('gh-token');
    });

    it('explains that a service connection is required instead of using the Azure DevOps token', () => {
        delete process.env.INPUT_GITHUBCONNECTION;
        expect(() => getSettings()).toThrow(/gitHubConnection/);
    });

    it('fails when the service connection holds no access token', () => {
        process.env['ENDPOINT_AUTH_conn-id'] = JSON.stringify({scheme: 'Other', parameters: {}});
        expect(() => getSettings()).toThrow(/Other/);
    });

    it('ignores the GitHub settings for Azure Repos', () => {
        process.env.BUILD_REPOSITORY_PROVIDER = 'TfsGit';
        const settings = getSettings();
        expect(settings.Environment.gitHubPullRequestNumber).toBeUndefined();
        expect(settings.Parameters.token).toBe('ado-token');
    });
});
