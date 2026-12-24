import assert from 'node:assert/strict';
import {
  ApiError,
  apiFetch,
  getAuthToken,
  isWorkspaceTokenErrorCode,
  setAuthToken,
  setTokenRefresher,
} from '../src/lib/api.ts';
import { WORKSPACE_SCOPES } from '../src/lib/googleWorkspaceAuth.ts';
import {
  WORKSPACE_FALLBACK_TOKEN_HEADER,
  WORKSPACE_PRIMARY_TOKEN_HEADER,
  buildWorkspaceHeaders,
  workspaceApiFetch,
} from '../src/lib/workspaceClient.ts';
import {
  WorkspaceAssetAccessError,
  WorkspaceTokenError,
  buildWorkspaceHeaderDiagnostics,
  classifyGoogleTokenError,
  ensureWorkspaceDriveHierarchy,
  extractWorkspaceAccessTokenFromHeaders,
  findDriveFileByNameInFolder,
  getDriveFileIfActive,
  inspectGoogleTokenInfo,
  replaceDriveFileBuffer,
  uploadBufferToDriveFolder,
  verifyLegacySpreadsheetAccess,
  syncWorkspaceSheetsData,
} from '../src/lib/googleWorkspaceServer.ts';
import {
  decryptWorkspaceToken,
  encryptWorkspaceToken,
  isWorkspaceEncryptionKeyConfigured,
} from '../src/lib/workspaceTokenCrypto.ts';
import {
  WORKSPACE_OAUTH_NONCE_COOKIE,
  buildGoogleOAuthAuthorizeUrl,
  clearPendingWorkspaceOAuthStatesForTest,
  consumeWorkspaceOAuthSession,
  consumeWorkspaceOAuthSessionDetailed,
  createWorkspaceOAuthSession,
  exchangeGoogleAuthorizationCode,
  getValidWorkspaceAccessToken,
  getWorkspaceOAuthEnvStatus,
  parseCookieHeader,
  renderWorkspaceOAuthCallbackHtml,
  resolveGoogleRedirectUri,
  resolveRequestOrigin,
  withWorkspaceAccessToken,
  type WorkspaceTokenStore,
} from '../src/lib/workspaceOAuthServer.ts';
import { WORKSPACE_REQUIRED_APIS } from '../src/lib/googleWorkspaceTypes.ts';
import { VALID_USER_ROLES, resolveEffectivePermissions } from '../src/lib/security.ts';
import { DOC_SLOTS, getDocumentTypeLabel } from '../src/lib/constants.ts';
import { BACKUP_TABLE_NAMES } from '../src/db/backupRestore.ts';
import type { WorkspaceOAuthTokenRecord } from '../src/db/workspaceRepository.ts';

function runTest(name: string, fn: () => Promise<void> | void) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`[PASS] ${name}`);
    });
}

async function withMockedFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response,
  fn: () => Promise<void>,
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler as typeof globalThis.fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function main() {
  // 1. Existing WORKSPACE_SCOPES must remain intact (no drive.file, no gmail)
  await runTest('WORKSPACE_SCOPES retains drive, spreadsheets, documents only', () => {
    assert.deepEqual([...WORKSPACE_SCOPES], [
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/documents',
    ]);
  });

  // 2. Client header builder & server extraction + boolean-only diagnostics
  await runTest('Workspace headers set primary+fallback and server extracts fallback safely', () => {
    const token = 'ya29.test-sample-token-12345';
    const headers = buildWorkspaceHeaders({ 'X-Custom-Header': 'keep-me' }, token);

    assert.equal(headers.get(WORKSPACE_PRIMARY_TOKEN_HEADER), token);
    assert.equal(headers.get(WORKSPACE_FALLBACK_TOKEN_HEADER), token);
    assert.equal(headers.get('X-Custom-Header'), 'keep-me');

    // Empty / invalid literal tokens must strip both headers
    const cleared = buildWorkspaceHeaders(headers, 'null');
    assert.equal(cleared.has(WORKSPACE_PRIMARY_TOKEN_HEADER), false);
    assert.equal(cleared.has(WORKSPACE_FALLBACK_TOKEN_HEADER), false);

    // Server extracts from primary or fallback (when proxy strips X-Google-*)
    assert.equal(
      extractWorkspaceAccessTokenFromHeaders({
        'x-google-access-token': token,
      }),
      token,
    );
    assert.equal(
      extractWorkspaceAccessTokenFromHeaders({
        'x-workspace-access-token': token,
      }),
      token,
    );
    assert.equal(
      extractWorkspaceAccessTokenFromHeaders({
        'x-google-access-token': 'undefined',
        'x-workspace-access-token': '  ',
      }),
      null,
    );

    const diag = buildWorkspaceHeaderDiagnostics({
      authorization: 'Bearer app-jwt',
      'x-workspace-access-token': token,
    });
    assert.deepEqual(diag, {
      hasAuthorizationHeader: true,
      hasGoogleAccessTokenHeader: false,
      hasWorkspaceAccessTokenHeader: true,
      hasResolvedWorkspaceToken: true,
      tokenSourceHeader: 'x-workspace-access-token',
    });
    // Ensure diagnostics payload never leaks any token substring
    const serialized = JSON.stringify(diag);
    assert.equal(serialized.includes(token), false);
    assert.equal(serialized.includes('app-jwt'), false);
  });

  // 3. apiFetch preserves custom headers across initial attempt AND 401 token refresh retry
  await runTest('apiFetch preserves Workspace headers on initial request and 401 retry', async () => {
    const seenHeaders: Array<{ auth: string | null; primary: string | null; fallback: string | null }> = [];
    setAuthToken('app-token-expired');
    setTokenRefresher(async () => 'app-token-refreshed');

    try {
      await withMockedFetch(async (_url, init) => {
        const h = new Headers(init?.headers || {});
        seenHeaders.push({
          auth: h.get('Authorization'),
          primary: h.get(WORKSPACE_PRIMARY_TOKEN_HEADER),
          fallback: h.get(WORKSPACE_FALLBACK_TOKEN_HEADER),
        });
        if (seenHeaders.length === 1) {
          return new Response(JSON.stringify({ error: 'Token expired' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }, async () => {
        const result = await apiFetch<{ ok: boolean }>('/api/workspace/connect', {
          method: 'POST',
          headers: buildWorkspaceHeaders(undefined, 'ya29.ws-token-abc'),
          body: JSON.stringify({ confirmed: true }),
        });
        assert.equal(result.ok, true);
      });

      assert.equal(seenHeaders.length, 2);
      assert.equal(seenHeaders[0].auth, 'Bearer app-token-expired');
      assert.equal(seenHeaders[0].primary, 'ya29.ws-token-abc');
      assert.equal(seenHeaders[0].fallback, 'ya29.ws-token-abc');
      assert.equal(seenHeaders[1].auth, 'Bearer app-token-refreshed');
      assert.equal(seenHeaders[1].primary, 'ya29.ws-token-abc');
      assert.equal(seenHeaders[1].fallback, 'ya29.ws-token-abc');
      assert.equal(getAuthToken(), 'app-token-refreshed');
    } finally {
      setTokenRefresher(null);
      setAuthToken(null);
    }
  });

  // 4. HTTP 428 Workspace error must NOT log out or clear main app auth token
  await runTest('HTTP 428 Workspace errors do not clear primary app auth token', async () => {
    setAuthToken('primary-app-session-token');
    let refresherCalled = false;
    setTokenRefresher(async () => {
      refresherCalled = true;
      return 'should-not-run';
    });

    try {
      await withMockedFetch(async () => {
        return new Response(
          JSON.stringify({
            error: 'Token Workspace tidak ditemukan.',
            code: 'WORKSPACE_TOKEN_MISSING',
          }),
          {
            status: 428,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }, async () => {
        await assert.rejects(
          () =>
            workspaceApiFetch('/api/workspace/test-connection', {
              method: 'POST',
              accessToken: 'ya29.ws-in-browser',
              requireWorkspaceToken: true,
              body: JSON.stringify({}),
            }),
          (err: unknown) => {
            assert.ok(err instanceof ApiError);
            assert.equal(err.status, 428);
            assert.equal(err.code, 'WORKSPACE_TOKEN_MISSING');
            assert.match(err.message, /proxy|cache/i);
            return true;
          },
        );
      });

      assert.equal(refresherCalled, false);
      assert.equal(getAuthToken(), 'primary-app-session-token');
    } finally {
      setTokenRefresher(null);
      setAuthToken(null);
    }
  });

  // 5. classifyGoogleTokenError & uploadBufferToDriveFolder 401 -> WorkspaceTokenError (428)
  await runTest('uploadBufferToDriveFolder classifies Google 401 into WorkspaceTokenError 428', async () => {
    assert.equal(classifyGoogleTokenError('Invalid Credentials'), 'WORKSPACE_TOKEN_INVALID');
    assert.equal(classifyGoogleTokenError('Token has been expired or revoked.'), 'WORKSPACE_TOKEN_EXPIRED');

    await withMockedFetch(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 401,
            message: 'Request had invalid authentication credentials. Expected OAuth 2 access token.',
          },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    }, async () => {
      await assert.rejects(
        () =>
          uploadBufferToDriveFolder('ya29.bad', {
            folderId: 'folder-1',
            fileName: 'doc.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('test'),
          }),
        (err: unknown) => {
          assert.ok(err instanceof WorkspaceTokenError);
          assert.equal(err.status, 428);
          assert.equal(err.code, 'WORKSPACE_TOKEN_INVALID');
          return true;
        },
      );
    });
  });

  // 6. Legacy Drive root/subfolders must NEVER be recreated or overwritten on 403/404/trashed
  await runTest('ensureWorkspaceDriveHierarchy protects legacy Drive folder IDs on 403/404/trashed', async () => {
    for (const scenario of [
      { status: 403, body: { error: { code: 403, message: 'Forbidden' } }, expectedCode: 'WORKSPACE_ASSET_ACCESS_DENIED' },
      { status: 404, body: { error: { code: 404, message: 'File not found' } }, expectedCode: 'WORKSPACE_ASSET_NOT_FOUND' },
      { status: 200, body: { id: 'legacy-root-id', name: 'SPMB', mimeType: 'application/vnd.google-apps.folder', trashed: true }, expectedCode: 'WORKSPACE_ASSET_NOT_FOUND' },
    ]) {
      let postFolderCreationCalls = 0;
      await withMockedFetch(async (_url, init) => {
        if ((init?.method || 'GET').toUpperCase() === 'POST') {
          postFolderCreationCalls += 1;
        }
        return new Response(JSON.stringify(scenario.body), {
          status: scenario.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }, async () => {
        await assert.rejects(
          () =>
            ensureWorkspaceDriveHierarchy(
              'ya29.valid',
              'legacy-root-id',
              { data_pendaftar: { id: 'legacy-sub-1', name: 'DATA PENDAFTAR' } },
              'SPMB SMP Xaverius Metro TA 2027-2028',
            ),
          (err: unknown) => {
            assert.ok(err instanceof WorkspaceAssetAccessError);
            assert.equal(err.status, 409);
            assert.equal(err.code, scenario.expectedCode);
            assert.equal(err.assetType, 'ROOT_FOLDER');
            return true;
          },
        );
      });
      assert.equal(postFolderCreationCalls, 0);
    }

    // Also verify existing subfolder ID protection when root is accessible but subfolder returns 404
    let calls = 0;
    let folderCreated = false;
    await withMockedFetch(async (url, init) => {
      calls += 1;
      if ((init?.method || 'GET').toUpperCase() === 'POST') {
        folderCreated = true;
      }
      if (String(url).includes('legacy-root-id')) {
        return new Response(
          JSON.stringify({ id: 'legacy-root-id', name: 'SPMB', mimeType: 'application/vnd.google-apps.folder', trashed: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: { code: 404, message: 'Subfolder missing' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }, async () => {
      await assert.rejects(
        () =>
          ensureWorkspaceDriveHierarchy(
            'ya29.valid',
            'legacy-root-id',
            { data_pendaftar: { id: 'legacy-sub-1', name: 'DATA PENDAFTAR' } },
            'SPMB',
          ),
        (err: unknown) => {
          assert.ok(err instanceof WorkspaceAssetAccessError);
          assert.equal(err.assetType, 'SUBFOLDER');
          assert.equal(err.code, 'WORKSPACE_ASSET_NOT_FOUND');
          return true;
        },
      );
    });
    assert.equal(calls, 2);
    assert.equal(folderCreated, false);

    // Non-strict mode still returns null for missing temp file
    await withMockedFetch(async () => {
      return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }, async () => {
      const res = await getDriveFileIfActive('ya29.valid', 'temp-id', { strict: false });
      assert.equal(res, null);
    });
  });

  // 7. Legacy Spreadsheet ID must NEVER be overwritten or replaced when access fails
  await runTest('verifyLegacySpreadsheetAccess & syncWorkspaceSheetsData stop cleanly on 403/404', async () => {
    for (const status of [403, 404]) {
      let writeCalls = 0;
      await withMockedFetch(async (_url, init) => {
        if ((init?.method || 'GET').toUpperCase() !== 'GET') {
          writeCalls += 1;
        }
        return new Response(
          JSON.stringify({ error: { code: status, message: status === 403 ? 'Forbidden' : 'Not found' } }),
          { status, headers: { 'Content-Type': 'application/json' } },
        );
      }, async () => {
        await assert.rejects(
          () => verifyLegacySpreadsheetAccess('ya29.valid', 'legacy-sheet-id'),
          (err: unknown) => {
            assert.ok(err instanceof WorkspaceAssetAccessError);
            assert.equal(err.status, 409);
            assert.equal(err.assetType, 'SPREADSHEET');
            assert.equal(
              err.code,
              status === 403 ? 'WORKSPACE_ASSET_ACCESS_DENIED' : 'WORKSPACE_ASSET_NOT_FOUND',
            );
            return true;
          },
        );

        await assert.rejects(
          () =>
            syncWorkspaceSheetsData('ya29.valid', 'legacy-sheet-id', {
              academicYearCode: '2027-2028',
              applicants: [],
              reportSummary: {
                breakdowns: {
                  byGender: [],
                  byOriginSchool: [],
                  byDistrict: [],
                  byReligion: [],
                  byPath: [],
                  byStatus: [],
                  byMonth: [],
                  byRegistrationMode: [],
                  byFileReturnStatus: [],
                  byInterviewStatus: [],
                  byInitialPaymentStatus: [],
                },
              },
            }),
          (err: unknown) => err instanceof WorkspaceAssetAccessError && err.assetType === 'SPREADSHEET',
        );
      });
      assert.equal(writeCalls, 0);
    }
  });

  // 8. inspectGoogleTokenInfo keeps GET, normalizes string/number expires_in, handles non-JSON safely, and separates 400/401 from 403/429/5xx
  await runTest('inspectGoogleTokenInfo handles GET, expires_in string/number, non-JSON, 400/401 vs 403/429/5xx without leaking token', async () => {
    const sampleSecret = 'ya29.super-secret-mock-token-value';
    const capturedConsole: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origErr = console.error;
    console.log = (...args: unknown[]) => capturedConsole.push(args.map(String).join(' '));
    console.warn = (...args: unknown[]) => capturedConsole.push(args.map(String).join(' '));
    console.error = (...args: unknown[]) => capturedConsole.push(args.map(String).join(' '));

    try {
      // 8a. Valid GET with expires_in as string and number
      for (const expiresVal of ['3599', 3599]) {
        let seenMethod = '';
        let seenCacheControl: string | null = null;
        await withMockedFetch(async (_url, init) => {
          seenMethod = (init?.method || 'GET').toUpperCase();
          seenCacheControl = new Headers(init?.headers || {}).get('Cache-Control');
          return new Response(
            JSON.stringify({
              email: 'uji@example.com',
              scope:
                'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets',
              expires_in: expiresVal,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }, async () => {
          const info = await inspectGoogleTokenInfo(sampleSecret);
          assert.equal(seenMethod, 'GET');
          assert.equal(seenCacheControl, 'no-store');
          assert.equal(info.email, 'uji@example.com');
          assert.equal(info.expires_in, '3599');
          assert.deepEqual(info.grantedScopes, [
            'https://www.googleapis.com/auth/drive',
            'https://www.googleapis.com/auth/spreadsheets',
          ]);
        });
      }

      // 8b. Expired expires_in ("0", 0, -5) throws WORKSPACE_TOKEN_EXPIRED
      for (const expiredVal of ['0', 0, -5]) {
        await withMockedFetch(async () => {
          return new Response(
            JSON.stringify({
              email: 'uji@example.com',
              scope: 'https://www.googleapis.com/auth/drive',
              expires_in: expiredVal,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }, async () => {
          await assert.rejects(
            () => inspectGoogleTokenInfo(sampleSecret),
            (err: unknown) =>
              err instanceof WorkspaceTokenError && err.code === 'WORKSPACE_TOKEN_EXPIRED',
          );
        });
      }

      // 8c. HTTP 400 and 401 throw WorkspaceTokenError without leaking token
      for (const tc of [
        { status: 400, body: { error: 'invalid_token', error_description: 'Invalid Value' }, expected: 'WORKSPACE_TOKEN_INVALID' },
        { status: 401, body: { error_description: 'Token has been expired' }, expected: 'WORKSPACE_TOKEN_EXPIRED' },
      ]) {
        await withMockedFetch(async () => {
          return new Response(JSON.stringify(tc.body), {
            status: tc.status,
            headers: { 'Content-Type': 'application/json' },
          });
        }, async () => {
          await assert.rejects(
            () => inspectGoogleTokenInfo(sampleSecret),
            (err: unknown) => {
              assert.ok(err instanceof WorkspaceTokenError);
              assert.equal(err.code, tc.expected);
              assert.equal(err.message.includes(sampleSecret), false);
              assert.equal(err.message.includes('access_token='), false);
              assert.equal((err.stack || '').includes(sampleSecret), false);
              return true;
            },
          );
        });
      }

      // 8d. HTTP 403, 429, 500, 502, 503 + non-JSON HTML + network errors throw operational Error (NOT WorkspaceTokenError)
      for (const status of [403, 429, 500, 502, 503]) {
        await withMockedFetch(async () => {
          return new Response(`<html><body>Error ${status}</body></html>`, {
            status,
            headers: { 'Content-Type': 'text/html' },
          });
        }, async () => {
          await assert.rejects(
            () => inspectGoogleTokenInfo(sampleSecret),
            (err: unknown) => {
              assert.ok(err instanceof Error);
              assert.equal(err instanceof WorkspaceTokenError, false);
              assert.equal(err.message.includes('<html>'), false);
              assert.equal(err.message.includes(sampleSecret), false);
              assert.equal(err.message.includes('access_token='), false);
              assert.equal((err.stack || '').includes(sampleSecret), false);
              return true;
            },
          );
        });
      }

      // HTTP 200 with non-JSON payload is safely rejected
      await withMockedFetch(async () => {
        return new Response('not-valid-json', { status: 200 });
      }, async () => {
        await assert.rejects(
          () => inspectGoogleTokenInfo(sampleSecret),
          (err: unknown) => {
            assert.ok(err instanceof Error);
            assert.equal(err instanceof WorkspaceTokenError, false);
            assert.equal(err.message.includes('not-valid-json'), false);
            assert.equal(err.message.includes(sampleSecret), false);
            return true;
          },
        );
      });

      // Network failure does not leak URL or token
      await withMockedFetch(async () => {
        throw new TypeError(`fetch failed for https://oauth2.googleapis.com/tokeninfo?access_token=${sampleSecret}`);
      }, async () => {
        await assert.rejects(
          () => inspectGoogleTokenInfo(sampleSecret),
          (err: unknown) => {
            assert.ok(err instanceof Error);
            assert.equal(err instanceof WorkspaceTokenError, false);
            assert.equal(err.message.includes(sampleSecret), false);
            assert.equal((err.stack || '').includes(sampleSecret), false);
            return true;
          },
        );
      });

      // 8e. Operational HTTP 400 from server (without WORKSPACE_TOKEN_* code) does NOT qualify as token-clearing error in workspaceApiFetch
      await withMockedFetch(async () => {
        return new Response(
          JSON.stringify({
            error: 'Layanan verifikasi Google Workspace sedang menerima terlalu banyak permintaan (HTTP 429).',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }, async () => {
        await assert.rejects(
          () =>
            workspaceApiFetch('/api/workspace/test-connection', {
              method: 'POST',
              accessToken: sampleSecret,
              requireWorkspaceToken: true,
              body: JSON.stringify({}),
            }),
          (err: unknown) => {
            assert.ok(err instanceof ApiError);
            assert.equal(err.status, 400);
            assert.equal(isWorkspaceTokenErrorCode(err.code), false);
            return true;
          },
        );
      });

      assert.equal(capturedConsole.join('\n').includes(sampleSecret), false);
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origErr;
    }
  });

  // 9. Phase 2 hardening: res.text() rejection, strict finite decimal expires_in validation, and fixed sanitized 400/401 messages
  await runTest('inspectGoogleTokenInfo safely handles res.text() errors, malformed expires_in, and 400/401 raw error sanitization', async () => {
    const secretWithSpecialChars = 'ya29.secret/plus+eq=mock-token';
    const encodedSecret = encodeURIComponent(secretWithSpecialChars);
    const leakedUrl = `https://oauth2.googleapis.com/tokeninfo?access_token=${encodedSecret}`;
    const capturedConsole: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origErr = console.error;
    console.log = (...args: unknown[]) => capturedConsole.push(args.map(String).join(' '));
    console.warn = (...args: unknown[]) => capturedConsole.push(args.map(String).join(' '));
    console.error = (...args: unknown[]) => capturedConsole.push(args.map(String).join(' '));

    try {
      // 9a. res.text() failure throws fixed operational Error without leaking token, URL, cause, or original stream error
      await withMockedFetch(async () => {
        const fakeRes = {
          ok: true,
          status: 200,
          text: async () => {
            const innerErr = new TypeError(`terminated stream while reading ${leakedUrl} (${secretWithSpecialChars})`);
            (innerErr as Error & { cause?: unknown }).cause = new Error(`raw cause: ${leakedUrl}`);
            throw innerErr;
          },
        };
        return fakeRes as unknown as Response;
      }, async () => {
        await assert.rejects(
          () => inspectGoogleTokenInfo(secretWithSpecialChars),
          (err: unknown) => {
            assert.ok(err instanceof Error);
            assert.equal(err instanceof WorkspaceTokenError, false);
            assert.equal((err as Error & { cause?: unknown }).cause, undefined);
            assert.equal(err.message.includes('terminated'), false);
            assert.equal(err.message.includes(secretWithSpecialChars), false);
            assert.equal(err.message.includes(encodedSecret), false);
            assert.equal(err.message.includes('oauth2.googleapis.com'), false);
            assert.equal(err.message.includes('access_token='), false);
            assert.equal((err.stack || '').includes(secretWithSpecialChars), false);
            assert.equal((err.stack || '').includes(encodedSecret), false);
            assert.equal((err.stack || '').includes('oauth2.googleapis.com'), false);
            return true;
          },
        );
      });

      // 9b. expires_in valid positive decimal strings/numbers vs expired (<= 0) vs malformed (operational Error, NOT WorkspaceTokenError)
      for (const validVal of ['3599', ' 120 ', '12.5', 3599, 1]) {
        await withMockedFetch(async () => {
          return new Response(
            JSON.stringify({
              email: 'uji@example.com',
              scope: 'https://www.googleapis.com/auth/drive',
              expires_in: validVal,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }, async () => {
          const info = await inspectGoogleTokenInfo(secretWithSpecialChars);
          assert.equal(info.expires_in, String(validVal).trim());
        });
      }

      for (const expiredVal of ['0', '-0', '0.0', '-5', '-1.5', 0, -0, -5]) {
        await withMockedFetch(async () => {
          return new Response(
            JSON.stringify({
              email: 'uji@example.com',
              scope: 'https://www.googleapis.com/auth/drive',
              expires_in: expiredVal,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }, async () => {
          await assert.rejects(
            () => inspectGoogleTokenInfo(secretWithSpecialChars),
            (err: unknown) =>
              err instanceof WorkspaceTokenError && err.code === 'WORKSPACE_TOKEN_EXPIRED',
          );
        });
      }

      const malformedRawPayloads: string[] = [
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: '' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: '   ' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: 'abc' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: 'Infinity' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: '-Infinity' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: 'NaN' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: '0x10' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: '1e2' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: '1e500' }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: null }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive', expires_in: {} }),
        JSON.stringify({ email: 'uji@example.com', scope: 'https://www.googleapis.com/auth/drive' }),
        '{"email":"uji@example.com","scope":"https://www.googleapis.com/auth/drive","expires_in":1e500}',
        '{"email":"uji@example.com","scope":"https://www.googleapis.com/auth/drive","expires_in":-1e500}',
      ];

      for (const rawPayload of malformedRawPayloads) {
        await withMockedFetch(async () => {
          return new Response(rawPayload, {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }, async () => {
          await assert.rejects(
            () => inspectGoogleTokenInfo(secretWithSpecialChars),
            (err: unknown) => {
              assert.ok(err instanceof Error);
              assert.equal(err instanceof WorkspaceTokenError, false);
              assert.equal(err.message.includes(secretWithSpecialChars), false);
              assert.equal(err.message.includes(encodedSecret), false);
              return true;
            },
          );
        });
      }

      // Also verify JS numeric NaN / Infinity / -Infinity directly when returned by parser
      const origJsonParse = JSON.parse;
      for (const nonFiniteNum of [NaN, Infinity, -Infinity]) {
        JSON.parse = (() => ({
          email: 'uji@example.com',
          scope: 'https://www.googleapis.com/auth/drive',
          expires_in: nonFiniteNum,
        })) as typeof JSON.parse;
        try {
          await withMockedFetch(async () => {
            return new Response('{"placeholder":true}', {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }, async () => {
            await assert.rejects(
              () => inspectGoogleTokenInfo(secretWithSpecialChars),
              (err: unknown) => err instanceof Error && !(err instanceof WorkspaceTokenError),
            );
          });
        } finally {
          JSON.parse = origJsonParse;
        }
      }

      // 9c. HTTP 400/401 never forward raw error_description, URL, encoded token, or internal details
      const errorCases = [
        {
          status: 400,
          body: JSON.stringify({
            error: 'invalid_request',
            error_description: `Invalid Value at ${leakedUrl} raw=${secretWithSpecialChars} internal_gateway_trace`,
          }),
          expectedCode: 'WORKSPACE_TOKEN_INVALID' as const,
        },
        {
          status: 401,
          body: JSON.stringify({
            error: 'invalid_token',
            error_description: `Token has been expired for ${leakedUrl} (${secretWithSpecialChars})`,
          }),
          expectedCode: 'WORKSPACE_TOKEN_EXPIRED' as const,
        },
        {
          status: 401,
          body: `<html>Unauthorized ${leakedUrl} ${secretWithSpecialChars}</html>`,
          expectedCode: 'WORKSPACE_TOKEN_INVALID' as const,
        },
      ];

      for (const tc of errorCases) {
        await withMockedFetch(async () => {
          return new Response(tc.body, { status: tc.status });
        }, async () => {
          await assert.rejects(
            () => inspectGoogleTokenInfo(secretWithSpecialChars),
            (err: unknown) => {
              assert.ok(err instanceof WorkspaceTokenError);
              assert.equal(err.code, tc.expectedCode);
              assert.equal(err.message.includes('Invalid Value'), false);
              assert.equal(err.message.includes('internal_gateway_trace'), false);
              assert.equal(err.message.includes('<html>'), false);
              assert.equal(err.message.includes('oauth2.googleapis.com'), false);
              assert.equal(err.message.includes('access_token='), false);
              assert.equal(err.message.includes(secretWithSpecialChars), false);
              assert.equal(err.message.includes(encodedSecret), false);
              assert.equal((err.stack || '').includes(secretWithSpecialChars), false);
              assert.equal((err.stack || '').includes(encodedSecret), false);
              return true;
            },
          );
        });
      }

      assert.equal(capturedConsole.join('\n').includes(secretWithSpecialChars), false);
      assert.equal(capturedConsole.join('\n').includes(encodedSecret), false);
      assert.equal(capturedConsole.join('\n').includes('oauth2.googleapis.com'), false);
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origErr;
    }
  });

  // 10. AES-256-GCM token encryption requires configured key, binds AAD per kind, and rejects tampering
  await runTest('workspaceTokenCrypto encrypts/decrypts AES-256-GCM safely without fallback secrets', () => {
    const prevKey = process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
    try {
      delete process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
      assert.equal(isWorkspaceEncryptionKeyConfigured(), false);
      assert.throws(() => encryptWorkspaceToken('1//refresh-secret', 'refresh_token'));

      process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = 'short-key';
      assert.equal(isWorkspaceEncryptionKeyConfigured(), false);
      assert.throws(() => encryptWorkspaceToken('1//refresh-secret', 'refresh_token'));

      // 64-char hex key (32 bytes)
      process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      assert.equal(isWorkspaceEncryptionKeyConfigured(), true);

      const refreshPlain = '1//0g-school-refresh-token-xyz';
      const accessPlain = 'ya29.school-access-token-abc';
      const encRefresh = encryptWorkspaceToken(refreshPlain, 'refresh_token');
      const encAccess = encryptWorkspaceToken(accessPlain, 'access_token');

      assert.ok(encRefresh.startsWith('wenc:v1:'));
      assert.equal(encRefresh.includes(refreshPlain), false);
      assert.equal(decryptWorkspaceToken(encRefresh, 'refresh_token'), refreshPlain);
      assert.equal(decryptWorkspaceToken(encAccess, 'access_token'), accessPlain);

      // AAD kind mismatch must fail
      assert.throws(() => decryptWorkspaceToken(encAccess, 'refresh_token'));

      // Tampering must fail
      const parts = encRefresh.split(':');
      parts[4] = parts[4].slice(0, -2) + 'AA';
      assert.throws(() => decryptWorkspaceToken(parts.join(':'), 'refresh_token'));
    } finally {
      if (prevKey === undefined) delete process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
      else process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = prevKey;
    }
  });

  // 11. OAuth authorize URL + single-use state & SHA-256 nonce cookie validation
  await runTest('Server OAuth authorize URL and single-use state/nonce verification', () => {
    clearPendingWorkspaceOAuthStatesForTest();
    const redirectUri = 'https://spmb.smpxaveriusmetro.sch.id/api/workspace/oauth/callback';
    const { state, nonce } = createWorkspaceOAuthSession({
      userId: 1,
      userName: 'Admin Sekolah',
      redirectUri,
      origin: 'https://spmb.smpxaveriusmetro.sch.id',
    });

    const authUrl = new URL(
      buildGoogleOAuthAuthorizeUrl({
        clientId: 'test-client-id.apps.googleusercontent.com',
        redirectUri,
        state,
      }),
    );
    assert.equal(authUrl.origin, 'https://accounts.google.com');
    assert.equal(authUrl.searchParams.get('access_type'), 'offline');
    assert.equal(authUrl.searchParams.get('prompt'), 'consent select_account');
    assert.equal(authUrl.searchParams.get('response_type'), 'code');
    assert.equal(authUrl.searchParams.get('state'), state);
    assert.equal(authUrl.searchParams.get('scope'), WORKSPACE_SCOPES.join(' '));

    const cookies = parseCookieHeader(
      `other=1; ${WORKSPACE_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
    );
    assert.equal(cookies[WORKSPACE_OAUTH_NONCE_COOKIE], nonce);

    // Wrong nonce fails AND consumes state (single-use)
    assert.equal(consumeWorkspaceOAuthSession(state, 'wrong-nonce'), null);
    assert.equal(consumeWorkspaceOAuthSession(state, nonce), null);

    // Valid pair succeeds once, replay fails
    const second = createWorkspaceOAuthSession({
      userId: 2,
      userName: 'Admin Dua',
      redirectUri,
      origin: 'https://spmb.smpxaveriusmetro.sch.id',
    });
    const entry = consumeWorkspaceOAuthSession(second.state, second.nonce);
    assert.ok(entry);
    assert.equal(entry.userId, 2);
    assert.equal(consumeWorkspaceOAuthSession(second.state, second.nonce), null);

    // Behind reverse proxy with internal host localhost:3000, APP_URL must win for Preview origin & redirect_uri;
    // on Production host, Production origin MUST win even if GOOGLE_REDIRECT_URI & APP_URL still hold Preview URL
    const prevAppUrl = process.env.APP_URL;
    const prevRedirectUri = process.env.GOOGLE_REDIRECT_URI;
    const prevKey = process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
    try {
      process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      process.env.APP_URL = 'https://ais-dev-tavdem3s2hn3nco4ww6wvv-976295594285.asia-northeast1.run.app';
      process.env.GOOGLE_REDIRECT_URI =
        'https://ais-dev-tavdem3s2hn3nco4ww6wvv-976295594285.asia-northeast1.run.app/api/workspace/oauth/callback';

      const previewReq = { headers: { host: 'localhost:3000' }, protocol: 'http', secure: false };
      assert.equal(
        resolveRequestOrigin(previewReq),
        'https://ais-dev-tavdem3s2hn3nco4ww6wvv-976295594285.asia-northeast1.run.app',
      );
      assert.equal(
        resolveGoogleRedirectUri(previewReq),
        'https://ais-dev-tavdem3s2hn3nco4ww6wvv-976295594285.asia-northeast1.run.app/api/workspace/oauth/callback',
      );

      const prodReq = {
        headers: {
          host: 'spmb-smp-xaverius-metro-2728.ai.studio:443',
          'x-forwarded-proto': 'https',
        },
        protocol: 'https',
        secure: true,
      };
      assert.equal(resolveRequestOrigin(prodReq), 'https://spmb-smp-xaverius-metro-2728.ai.studio');
      assert.equal(
        resolveGoogleRedirectUri(prodReq),
        'https://spmb-smp-xaverius-metro-2728.ai.studio/api/workspace/oauth/callback',
      );

      // Multi-instance Cloud Run guarantee: clear local memory map (simulating Instance B receiving callback)
      // and verify sealed wsst:v1 state + nonce cookie still validate and remain single-use
      const crossSession = createWorkspaceOAuthSession({
        userId: 7,
        userName: 'Admin Produksi',
        redirectUri: 'https://spmb-smp-xaverius-metro-2728.ai.studio/api/workspace/oauth/callback',
        origin: 'https://spmb-smp-xaverius-metro-2728.ai.studio',
      });
      assert.ok(crossSession.state.startsWith('wsst:v1:'));
      globalThis.__spmbWorkspaceOAuthStates?.delete(crossSession.state);

      // Missing cookie reports COOKIE_MISSING on first attempt, then replay reports STATE_REPLAYED
      const missingCookieRes = consumeWorkspaceOAuthSessionDetailed(crossSession.state, undefined);
      assert.equal(missingCookieRes.ok, false);
      if (!missingCookieRes.ok) assert.equal(missingCookieRes.reason, 'COOKIE_MISSING');
      const replayAfterMissingCookie = consumeWorkspaceOAuthSessionDetailed(
        crossSession.state,
        crossSession.nonce,
      );
      assert.equal(replayAfterMissingCookie.ok, false);
      if (!replayAfterMissingCookie.ok) {
        assert.equal(replayAfterMissingCookie.reason, 'STATE_REPLAYED');
      }

      // Valid cross-instance consumption (Instance A creates -> Instance B consumes without local Map entry)
      const crossSession2 = createWorkspaceOAuthSession({
        userId: 8,
        userName: 'Admin Lintas Instance',
        redirectUri: 'https://spmb-smp-xaverius-metro-2728.ai.studio/api/workspace/oauth/callback',
        origin: 'https://spmb-smp-xaverius-metro-2728.ai.studio',
      });
      globalThis.__spmbWorkspaceOAuthStates?.delete(crossSession2.state);
      const validCross = consumeWorkspaceOAuthSessionDetailed(crossSession2.state, crossSession2.nonce);
      assert.equal(validCross.ok, true);
      if (validCross.ok) {
        assert.equal(validCross.entry.userId, 8);
        assert.equal(
          validCross.entry.redirectUri,
          'https://spmb-smp-xaverius-metro-2728.ai.studio/api/workspace/oauth/callback',
        );
      }
      const secondUse = consumeWorkspaceOAuthSessionDetailed(crossSession2.state, crossSession2.nonce);
      assert.equal(secondUse.ok, false);
      if (!secondUse.ok) assert.equal(secondUse.reason, 'STATE_REPLAYED');
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
      if (prevRedirectUri === undefined) delete process.env.GOOGLE_REDIRECT_URI;
      else process.env.GOOGLE_REDIRECT_URI = prevRedirectUri;
      if (prevKey === undefined) delete process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
      else process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = prevKey;
    }
  });

  // 12. Code exchange, cached access token reuse, concurrent single-flight refresh, and 401 retry
  await runTest('Centralized token exchange, single-flight refresh, and 401 auto-retry', async () => {
    const prevKey = process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
    const prevCid = process.env.GOOGLE_CLIENT_ID;
    const prevSec = process.env.GOOGLE_CLIENT_SECRET;
    process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = 'strong-school-workspace-encryption-key-2027';
    process.env.GOOGLE_CLIENT_ID = 'client-id-demo';
    process.env.GOOGLE_CLIENT_SECRET = 'super-secret-client-secret-value';

    try {
      // 12a. Code exchange error must never leak client_secret or code
      await withMockedFetch(async () => {
        return new Response(
          JSON.stringify({ error: 'invalid_grant', error_description: 'Bad code super-secret-client-secret-value' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }, async () => {
        await assert.rejects(
          () =>
            exchangeGoogleAuthorizationCode({
              code: 'auth-code-secret-123',
              redirectUri: 'https://example.com/api/workspace/oauth/callback',
            }),
          (err: unknown) => {
            assert.ok(err instanceof Error);
            assert.equal(err.message.includes('super-secret-client-secret-value'), false);
            assert.equal(err.message.includes('auth-code-secret-123'), false);
            return true;
          },
        );
      });

      // 12b. Single-flight refresh collapses 5 parallel expired-token calls into 1 token endpoint call
      const refreshPlain = '1//refresh-token-school-001';
      let record: WorkspaceOAuthTokenRecord = {
        provider: 'google',
        connectedEmail: 'spmb@smpxaveriusmetro.sch.id',
        connectedName: 'SPMB SMP Xaverius Metro',
        encryptedRefreshToken: encryptWorkspaceToken(refreshPlain, 'refresh_token'),
        encryptedAccessToken: encryptWorkspaceToken('ya29.expired-old', 'access_token'),
        accessTokenExpiresAt: new Date(Date.now() - 10_000),
        tokenScopes: [...WORKSPACE_SCOPES],
        tokenStatus: 'CONNECTED',
        tokenErrorMessage: null,
        connectedByUserId: 1,
        connectedByName: 'Admin',
        lastRefreshedAt: new Date(),
        updatedAt: new Date(),
      };

      const memStore: WorkspaceTokenStore = {
        getRecord: async () => record,
        updateAccessTokenOnly: async (patch) => {
          record = {
            ...record,
            encryptedAccessToken: patch.encryptedAccessToken,
            accessTokenExpiresAt: patch.accessTokenExpiresAt,
            encryptedRefreshToken: patch.encryptedRefreshToken ?? record.encryptedRefreshToken,
            tokenStatus: 'CONNECTED',
            tokenErrorMessage: null,
          };
        },
        markStatus: async (params) => {
          record = {
            ...record,
            tokenStatus: params.tokenStatus,
            tokenErrorMessage: params.tokenErrorMessage,
            ...(params.clearTokens
              ? {
                  encryptedRefreshToken: null,
                  encryptedAccessToken: null,
                  accessTokenExpiresAt: null,
                }
              : {}),
          };
        },
        upsertTokens: async () => record,
        clearTokens: async () => {
          record = {
            ...record,
            encryptedRefreshToken: null,
            encryptedAccessToken: null,
            accessTokenExpiresAt: null,
            tokenStatus: 'DISCONNECTED',
          };
        },
      };

      let refreshPostCount = 0;
      await withMockedFetch(async () => {
        refreshPostCount += 1;
        await new Promise((r) => setTimeout(r, 20));
        return new Response(
          JSON.stringify({
            access_token: 'ya29.fresh-token-1',
            expires_in: 3600,
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }, async () => {
        const tokens = await Promise.all([
          getValidWorkspaceAccessToken(false, memStore),
          getValidWorkspaceAccessToken(false, memStore),
          getValidWorkspaceAccessToken(false, memStore),
          getValidWorkspaceAccessToken(false, memStore),
          getValidWorkspaceAccessToken(false, memStore),
        ]);
        assert.equal(refreshPostCount, 1);
        assert.deepEqual(tokens, [
          'ya29.fresh-token-1',
          'ya29.fresh-token-1',
          'ya29.fresh-token-1',
          'ya29.fresh-token-1',
          'ya29.fresh-token-1',
        ]);

        // Subsequent call uses encrypted cached access token without calling Google again
        const cached = await getValidWorkspaceAccessToken(false, memStore);
        assert.equal(cached, 'ya29.fresh-token-1');
        assert.equal(refreshPostCount, 1);
      });

      // 12c. withWorkspaceAccessToken retries once on WorkspaceTokenError (e.g. Google 401)
      let opAttempt = 0;
      let retryRefreshCount = 0;
      await withMockedFetch(async () => {
        retryRefreshCount += 1;
        return new Response(
          JSON.stringify({
            access_token: 'ya29.fresh-token-2',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }, async () => {
        const out = await withWorkspaceAccessToken(async (tok) => {
          opAttempt += 1;
          if (opAttempt === 1) {
            assert.equal(tok, 'ya29.fresh-token-1');
            throw new WorkspaceTokenError('Expired', 'WORKSPACE_TOKEN_EXPIRED', 428);
          }
          assert.equal(tok, 'ya29.fresh-token-2');
          return 'ok-after-retry';
        }, memStore);
        assert.equal(out, 'ok-after-retry');
        assert.equal(opAttempt, 2);
        assert.equal(retryRefreshCount, 1);
      });
    } finally {
      if (prevKey === undefined) delete process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
      else process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = prevKey;
      if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevCid;
      if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSec;
    }
  });

  // 13. Transient refresh failure preserves refresh_token; invalid_grant marks REVOKED and disconnects cleanly
  await runTest('Refresh handles transient 503 vs invalid_grant revocation properly', async () => {
    const prevKey = process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
    const prevCid = process.env.GOOGLE_CLIENT_ID;
    const prevSec = process.env.GOOGLE_CLIENT_SECRET;
    process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = 'strong-school-workspace-encryption-key-2027';
    process.env.GOOGLE_CLIENT_ID = 'client-id-demo';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret-demo';

    try {
      let disconnectedInSettings = false;
      let record: WorkspaceOAuthTokenRecord = {
        provider: 'google',
        connectedEmail: 'spmb@smpxaveriusmetro.sch.id',
        connectedName: 'SPMB',
        encryptedRefreshToken: encryptWorkspaceToken('1//keep-me-on-503', 'refresh_token'),
        encryptedAccessToken: null,
        accessTokenExpiresAt: null,
        tokenScopes: [...WORKSPACE_SCOPES],
        tokenStatus: 'CONNECTED',
        tokenErrorMessage: null,
        connectedByUserId: 1,
        connectedByName: 'Admin',
        lastRefreshedAt: null,
        updatedAt: new Date(),
      };

      const store: WorkspaceTokenStore = {
        getRecord: async () => record,
        updateAccessTokenOnly: async () => {},
        markStatus: async (params) => {
          if (params.disconnectSettings) disconnectedInSettings = true;
          record = {
            ...record,
            tokenStatus: params.tokenStatus,
            tokenErrorMessage: params.tokenErrorMessage,
            ...(params.clearTokens ? { encryptedRefreshToken: null, encryptedAccessToken: null } : {}),
          };
        },
        upsertTokens: async () => record,
        clearTokens: async () => {},
      };

      // 503 transient failure MUST keep encryptedRefreshToken intact
      await withMockedFetch(async () => {
        return new Response('Service Unavailable', { status: 503 });
      }, async () => {
        await assert.rejects(
          () => getValidWorkspaceAccessToken(true, store),
          (err: unknown) => err instanceof Error && !(err instanceof WorkspaceTokenError),
        );
      });
      assert.ok(record.encryptedRefreshToken);
      assert.equal(disconnectedInSettings, false);

      // 400 invalid_grant MUST mark REVOKED, clear tokens, and disconnect settings
      await withMockedFetch(async () => {
        return new Response(
          JSON.stringify({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }, async () => {
        await assert.rejects(
          () => getValidWorkspaceAccessToken(true, store),
          (err: unknown) =>
            err instanceof WorkspaceTokenError && err.code === 'WORKSPACE_TOKEN_EXPIRED',
        );
      });
      assert.equal(record.tokenStatus, 'REVOKED');
      assert.equal(record.encryptedRefreshToken, null);
      assert.equal(disconnectedInSettings, true);
    } finally {
      if (prevKey === undefined) delete process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
      else process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = prevKey;
      if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevCid;
      if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSec;
    }
  });

  // 14. Callback HTML safety & Backup exclusion guarantee
  await runTest('OAuth callback HTML escapes XSS safely and backup excludes OAuth token tables', () => {
    const html = renderWorkspaceOAuthCallbackHtml({
      ok: true,
      email: 'spmb@smpxaveriusmetro.sch.id',
      message: 'Berhasil <script>alert(1)</script>',
      targetOrigin: 'https://spmb.smpxaveriusmetro.sch.id',
    });
    assert.equal(html.includes('<script>alert(1)</script>'), false);
    assert.equal(html.includes('WORKSPACE_OAUTH_SUCCESS'), true);
    assert.equal(html.includes('refresh_token'), false);
    assert.equal(html.includes('access_token'), false);

    assert.equal((BACKUP_TABLE_NAMES as readonly string[]).includes('googleWorkspaceOauthTokens'), false);
    assert.equal((BACKUP_TABLE_NAMES as readonly string[]).includes('google_workspace_oauth_tokens'), false);
  });

  // 15. OAuth env status non-secret diagnostics & SPMB role RBAC consistency
  await runTest('getWorkspaceOAuthEnvStatus hides secrets and RBAC preserves SPMB role boundaries', () => {
    const prevCid = process.env.GOOGLE_CLIENT_ID;
    const prevSec = process.env.GOOGLE_CLIENT_SECRET;
    const prevKey = process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
    const prevApp = process.env.APP_URL;
    const prevRedir = process.env.GOOGLE_REDIRECT_URI;
    try {
      process.env.GOOGLE_CLIENT_ID = '976295594285-exampleclientid.apps.googleusercontent.com';
      process.env.GOOGLE_CLIENT_SECRET = 'GOCSPX-super-secret-must-not-leak';
      process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      process.env.APP_URL = 'https://ais-dev-tavdem3s2hn3nco4ww6wvv-976295594285.asia-northeast1.run.app';
      delete process.env.GOOGLE_REDIRECT_URI;

      const status = getWorkspaceOAuthEnvStatus({ headers: { host: 'localhost:3000' } });
      assert.equal(status.oauthConfigured, true);
      assert.equal(status.missingEnvVars.length, 0);
      assert.equal(
        status.expectedRedirectUri,
        'https://ais-dev-tavdem3s2hn3nco4ww6wvv-976295594285.asia-northeast1.run.app/api/workspace/oauth/callback',
      );
      assert.equal(status.oauthEnvDetails.googleClientIdConfigured, true);
      assert.equal(status.oauthEnvDetails.googleClientSecretConfigured, true);
      assert.equal(status.oauthEnvDetails.encryptionKeyConfigured, true);
      assert.equal(status.oauthEnvDetails.googleRedirectUriExplicitConfigured, false);
      assert.deepEqual(status.oauthEnvDetails.requiredApis, [...WORKSPACE_REQUIRED_APIS]);
      assert.deepEqual(status.oauthEnvDetails.requiredScopes, [...WORKSPACE_SCOPES]);
      const serialized = JSON.stringify(status);
      assert.equal(serialized.includes('GOCSPX-super-secret-must-not-leak'), false);
      assert.equal(serialized.includes('0123456789abcdef0123456789abcdef'), false);
      assert.ok(status.oauthEnvDetails.clientIdHint?.includes('.apps.googleusercontent.com'));

      // Role permissions baseline: Admin, Kepala Sekolah, Operator/Bendahara, Panitia/Wawancara, Promosi (read-only override)
      const adminPerms = resolveEffectivePermissions('ADMINISTRATOR');
      const ksPerms = resolveEffectivePermissions('KEPALA_SEKOLAH');
      const bendaharaPerms = resolveEffectivePermissions('OPERATOR');
      const wawancaraPerms = resolveEffectivePermissions('PANITIA');
      const promosiPerms = resolveEffectivePermissions('PANITIA', {
        canCreateApplicant: false,
        canEditApplicant: false,
        canDeleteApplicant: false,
        canVerifyApplicant: false,
        canViewReports: true,
        canExportReports: false,
        canManageAcademicYears: false,
        canManageUsers: false,
        canManageSettings: false,
        canBackupRestore: false,
      });

      assert.equal(adminPerms.canManageSettings, true);
      assert.equal(ksPerms.canCreateApplicant, false);
      assert.equal(ksPerms.canExportReports, true);
      assert.equal(bendaharaPerms.canManageSettings, false);
      assert.equal(bendaharaPerms.canVerifyApplicant, true);
      assert.equal(wawancaraPerms.canExportReports, false);
      assert.equal(wawancaraPerms.canVerifyApplicant, true);
      assert.equal(promosiPerms.canViewReports, true);
      assert.equal(promosiPerms.canVerifyApplicant, false);
      assert.equal(promosiPerms.canManageSettings, false);
    } finally {
      if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevCid;
      if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSec;
      if (prevKey === undefined) delete process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY;
      else process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY = prevKey;
      if (prevApp === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevApp;
      if (prevRedir === undefined) delete process.env.GOOGLE_REDIRECT_URI;
      else process.env.GOOGLE_REDIRECT_URI = prevRedir;
    }
  });

  // 16. Sheets sync uses valueInputOption=RAW to preserve leading zeros & prevent formula injection
  await runTest('syncWorkspaceSheetsData uses valueInputOption RAW across all writes', async () => {
    const seenInputOptions: string[] = [];
    await withMockedFetch(async (url, init) => {
      const u = String(url);
      const method = (init?.method || 'GET').toUpperCase();
      if (u.includes('values:batchUpdate') && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as { valueInputOption?: string };
        seenInputOptions.push(String(body.valueInputOption));
      } else if (u.includes(':append') && method === 'POST') {
        seenInputOptions.push(new URL(u).searchParams.get('valueInputOption') || '');
      } else if (method === 'PUT' && u.includes('valueInputOption=')) {
        seenInputOptions.push(new URL(u).searchParams.get('valueInputOption') || '');
      }

      if (method === 'GET' && !u.includes('/values/')) {
        return new Response(
          JSON.stringify({
            spreadsheetId: 'sheet-raw-test',
            properties: { title: 'SPMB Master' },
            sheets: [
              'Semua_Pendaftar',
              'Data_Siswa_Diterima',
              'Berkas_Kembali',
              'Berkas_Belum_Kembali',
              'Sudah_Wawancara',
              'Belum_Wawancara',
              'Sudah_Bayar_Awal',
              'Belum_Bayar_Awal',
              'Rekap_Pendaftaran',
              'Rekap_Keuangan',
            ].map((title, idx) => ({ properties: { sheetId: idx + 1, title } })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (method === 'GET' && u.includes('/values/')) {
        return new Response(JSON.stringify({ values: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }, async () => {
      const res = await syncWorkspaceSheetsData('ya29.valid', 'sheet-raw-test', {
        academicYearCode: '2027-2028',
        applicants: [
          {
            registrationNumber: 'PPDB2728-001',
            registrationDate: '2026-12-01',
            registrationMode: 'ONLINE',
            fullName: '=HYPERLINK("http://evil.example","Test")',
            gender: 'L',
            nisn: '0012345678',
            nik: '0181010101010001',
            birthPlace: 'Metro',
            birthDate: '2014-05-10',
            religion: 'Katolik',
            address: 'Jl. Veteran',
            village: 'Metro',
            district: 'Metro Pusat',
            city: 'Metro',
            province: 'Lampung',
            whatsappNumber: '+6281234567890',
            originSchoolName: 'SD Xaverius',
            originSchoolNpsn: '10801234',
            originSchoolAddress: 'Metro',
            graduationYear: '2027',
            registrationPath: 'Reguler',
            residenceChoice: 'Orang Tua',
            currentStatus: 'DITERIMA',
            fileReturnStatus: 'SUDAH_DIKEMBALIKAN',
            fileSubmittedDate: '2026-12-01',
            fileReturnedDate: '2026-12-02',
            fileReceiverName: 'Panitia',
            fileNotes: null,
            documentCount: 4,
            documentLabels: 'KK, Akta',
            interviewStatus: 'SUDAH_WAWANCARA',
            interviewDate: '2026-12-03',
            interviewTime: '09:00',
            interviewerName: 'Guru',
            interviewNotes: null,
            initialPaymentStatus: 'SUDAH_BAYAR',
            initialPaymentAmount: 500000,
            tpaAttended: true,
            tpaScore: 85,
            tpaPassingScore: 70,
            tpaResultStatus: 'LULUS',
            tpaOverrideStatus: null,
            tpaSyncSource: null,
            tpaTestDate: '2026-12-04',
            tpaNotes: null,
            fatherName: 'Ayah',
            fatherJob: 'Swasta',
            fatherEducation: 'S1',
            fatherPhone: '081234567891',
            fatherIncome: 'Rp 5.000.000',
            motherName: 'Ibu',
            motherJob: 'Swasta',
            motherEducation: 'S1',
            motherPhone: '081234567892',
            motherIncome: 'Rp 3.000.000',
            guardianName: null,
            guardianPhone: null,
            parentAddress: 'Metro',
            sppMonthly: 350000,
            sppMonths: 1,
            sppTotal: 350000,
            uppAmount: 2000000,
            otherFeesTotal: 500000,
            uniformTotalQty: 6,
            uniformTotal: 750000,
            totalBill: 3600000,
            totalPaid: 500000,
            totalPendingConfirmation: 0,
            remainingDue: 3100000,
            billingStatus: 'CICILAN',
            transactionCount: 1,
            uniformQuantities: {
              kaosOlahraga: 1,
              seragamNasional: 1,
              seragamPramuka: 1,
              seragamYayasan: 1,
              seragamBatik: 1,
              seragamKhusus: 1,
            },
          },
        ],
        reportSummary: {
          breakdowns: {
            byGender: [],
            byOriginSchool: [],
            byDistrict: [],
            byReligion: [],
            byPath: [],
            byStatus: [],
            byMonth: [],
            byRegistrationMode: [],
            byFileReturnStatus: [],
            byInterviewStatus: [],
            byInitialPaymentStatus: [],
          },
        },
      });
      assert.equal(res.syncedApplicants, 1);
    });
    assert.ok(seenInputOptions.length >= 4);
    assert.equal(seenInputOptions.every((opt) => opt === 'RAW'), true);
  });

  // 17. findDriveFileByNameInFolder & replaceDriveFileBuffer prevent duplicate Biodata.json files
  await runTest('findDriveFileByNameInFolder and replaceDriveFileBuffer patch in place', async () => {
    let seenPatchUrl = '';
    let seenPatchMethod = '';
    let seenQuery = '';
    await withMockedFetch(async (url, init) => {
      const u = String(url);
      const method = (init?.method || 'GET').toUpperCase();
      if (method === 'GET') {
        seenQuery = new URL(u).searchParams.get('q') || '';
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'drive-biodata-1',
                name: "PPDB2728-001_O'Connor_Biodata.json",
                mimeType: 'application/json',
                webViewLink: 'https://drive.google.com/file/d/drive-biodata-1/view',
                appProperties: { spmbSha256: 'abc123' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      seenPatchUrl = u;
      seenPatchMethod = method;
      return new Response(
        JSON.stringify({
          id: 'drive-biodata-1',
          name: "PPDB2728-001_O'Connor_Biodata.json",
          mimeType: 'application/json',
          webViewLink: 'https://drive.google.com/file/d/drive-biodata-1/view',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }, async () => {
      const found = await findDriveFileByNameInFolder(
        'ya29.valid',
        'folder-data-pendaftar',
        "PPDB2728-001_O'Connor_Biodata.json",
      );
      assert.ok(found);
      assert.equal(found.id, 'drive-biodata-1');
      assert.equal(found.appProperties?.spmbSha256, 'abc123');
      assert.ok(seenQuery.includes("O\\'Connor"));
      assert.ok(seenQuery.includes("'folder-data-pendaftar' in parents"));

      const updated = await replaceDriveFileBuffer('ya29.valid', found.id, {
        fileName: found.name,
        mimeType: 'application/json',
        buffer: Buffer.from('{"updated":true}', 'utf8'),
        appProperties: { spmbSha256: 'def456' },
      });
      assert.equal(updated.id, 'drive-biodata-1');
      assert.equal(seenPatchMethod, 'PATCH');
      assert.ok(seenPatchUrl.includes('/upload/drive/v3/files/drive-biodata-1'));
    });
  });

  // 18. Staff team roles list excludes PANITIA while preserving legacy compatibility & FOTO removed from DOC_SLOTS
  await runTest('Staff team roles and DOC_SLOTS match updated SPMB requirements', () => {
    assert.deepEqual([...VALID_USER_ROLES], [
      'ADMINISTRATOR',
      'OPERATOR',
      'KEPALA_SEKOLAH',
      'BENDAHARA',
      'WAWANCARA',
      'PROMOSI',
    ]);
    assert.equal((VALID_USER_ROLES as readonly string[]).includes('PANITIA'), false);

    const bendahara = resolveEffectivePermissions('BENDAHARA');
    assert.equal(bendahara.canManageStamp, true);
    assert.equal(bendahara.canVerifyApplicant, true);
    assert.equal(bendahara.canExportReports, true);
    assert.equal(bendahara.canManageSettings, false);

    const wawancara = resolveEffectivePermissions('WAWANCARA');
    assert.equal(wawancara.canVerifyApplicant, true);
    assert.equal(wawancara.canEditApplicant, true);
    assert.equal(wawancara.canManageStamp, false);
    assert.equal(wawancara.canExportReports, false);

    const promosi = resolveEffectivePermissions('PROMOSI');
    assert.equal(promosi.canCreateApplicant, true);
    assert.equal(promosi.canViewReports, true);
    assert.equal(promosi.canVerifyApplicant, false);
    assert.equal(promosi.canManageStamp, false);

    // Legacy PANITIA accounts still resolve permissions cleanly without crashing
    const legacyPanitia = resolveEffectivePermissions('PANITIA');
    assert.equal(legacyPanitia.canVerifyApplicant, true);
    assert.equal(legacyPanitia.canCreateApplicant, true);

    // FOTO removed from upload form DOC_SLOTS, reordered cleanly, legacy label still readable
    const slotTypes = DOC_SLOTS.map((s) => s.type);
    assert.equal((slotTypes as readonly string[]).includes('FOTO'), false);
    assert.deepEqual(slotTypes, [
      'AKTA',
      'KK',
      'IJAZAH',
      'LAINNYA',
      'PIAGAM_1',
      'PIAGAM_2',
      'PIAGAM_3',
    ]);
    assert.equal(getDocumentTypeLabel('FOTO'), 'Foto Calon Murid (Arsip Lama)');
  });

  console.log('All Google Workspace connection & asset-protection tests passed.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
