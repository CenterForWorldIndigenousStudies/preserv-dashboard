import { generateKeyPairSync } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})

const SERVICE_ACCOUNT_JSON = JSON.stringify({
  client_email: 'dashboard-test@example.org',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
})

describe('googleDrive', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = SERVICE_ACCOUNT_JSON
    delete process.env.GOOGLE_SERVICE_ACCOUNT_FILE
    delete process.env.GOOGLE_INGEST_SOURCE_ROOT_FOLDER_IDS
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON
    delete process.env.GOOGLE_SERVICE_ACCOUNT_FILE
    delete process.env.GOOGLE_INGEST_SOURCE_ROOT_FOLDER_IDS
  })

  it('lists shared root folders through the Drive API', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'test-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              { id: 'folder-b', name: 'Beta' },
              { id: 'folder-a', name: 'Alpha' },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )

    const { listRootDriveFolders } = await import('@lib/googleDrive')
    const folders = await listRootDriveFolders()

    expect(folders).toEqual([
      { id: 'folder-a', name: 'Alpha' },
      { id: 'folder-b', name: 'Beta' },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://oauth2.googleapis.com/token')
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('sharedWithMe+%3D+true')
  })

  it('lists child folders under the requested parent id', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'test-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              { id: 'child-2', name: 'Zulu' },
              { id: 'child-1', name: 'Alpha' },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )

    const { listChildDriveFolders } = await import('@lib/googleDrive')
    const folders = await listChildDriveFolders('parent-123')

    expect(folders).toEqual([
      { id: 'child-1', name: 'Alpha' },
      { id: 'child-2', name: 'Zulu' },
    ])
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('parent-123')
  })

  it('lists files and folders across pages for the Process picker', async () => {
    const driveUrls: string[] = []
    fetchMock.mockImplementation((input: URL | string) => {
      const url = String(input)
      if (url.includes('oauth2.googleapis.com')) {
        return Promise.resolve(new Response(JSON.stringify({ access_token: 'test-token' }), { status: 200 }))
      }
      driveUrls.push(url)
      const isSecondPage = new URL(url).searchParams.get('pageToken') === 'next-page'
      return Promise.resolve(
        new Response(
          JSON.stringify(
            isSecondPage
              ? { files: [{ id: 'file-2', name: 'Second.pdf', mimeType: 'application/pdf', parents: ['parent'] }] }
              : {
                  files: [
                    { id: 'child', name: 'Child', mimeType: 'application/vnd.google-apps.folder', parents: ['parent'] },
                    { id: 'file-1', name: 'First.pdf', mimeType: 'application/pdf', parents: ['parent'] },
                    { id: 'hidden', name: '.hidden.pdf', mimeType: 'application/pdf', parents: ['parent'] },
                  ],
                  nextPageToken: 'next-page',
                },
          ),
          { status: 200 },
        ),
      )
    })

    const { listProcessDriveChildren } = await import('@lib/googleDrive')
    const first = await listProcessDriveChildren('parent')
    const second = await listProcessDriveChildren('parent', first.nextPageToken ?? undefined)

    expect(first).toEqual({
      items: [
        { id: 'child', name: 'Child', itemType: 'folder', parentId: 'parent' },
        { id: 'file-1', name: 'First.pdf', itemType: 'file', parentId: 'parent' },
      ],
      nextPageToken: 'next-page',
    })
    expect(second.items).toEqual([{ id: 'file-2', name: 'Second.pdf', itemType: 'file', parentId: 'parent' }])
    expect(new URL(driveUrls[1] ?? '').searchParams.get('pageToken')).toBe('next-page')
  })

  it('resolves selected Drive files and rejects a file outside configured roots', async () => {
    process.env.GOOGLE_INGEST_SOURCE_ROOT_FOLDER_IDS = '["root"]'
    fetchMock.mockImplementation((input: URL | string) => {
      const url = String(input)
      if (url.includes('oauth2.googleapis.com')) {
        return Promise.resolve(new Response(JSON.stringify({ access_token: 'test-token' }), { status: 200 }))
      }
      const fileId = new URL(url).pathname.split('/').at(-1)
      const files: Record<string, object> = {
        root: { id: 'root', name: 'Root', mimeType: 'application/vnd.google-apps.folder', parents: [] },
        allowed: { id: 'allowed', name: 'Allowed.pdf', mimeType: 'application/pdf', parents: ['root'], trashed: false },
        outside: {
          id: 'outside',
          name: 'Outside.pdf',
          mimeType: 'application/pdf',
          parents: ['other'],
          trashed: false,
        },
        hidden: { id: 'hidden', name: '.hidden.pdf', mimeType: 'application/pdf', parents: ['root'], trashed: false },
        other: { id: 'other', name: 'Other', mimeType: 'application/vnd.google-apps.folder', parents: [] },
      }
      return Promise.resolve(new Response(JSON.stringify(files[fileId ?? ''] ?? {}), { status: 200 }))
    })

    const { resolveProcessDriveSources, assertProcessDriveSourcesAllowed } = await import('@lib/googleDrive')
    expect(await resolveProcessDriveSources(['allowed'])).toEqual([
      { id: 'allowed', name: 'Allowed.pdf', itemType: 'file', parentId: 'root' },
    ])
    await expect(assertProcessDriveSourcesAllowed([], ['allowed'])).resolves.toBeUndefined()
    await expect(assertProcessDriveSourcesAllowed([], ['outside'])).rejects.toThrow('outside')
    await expect(assertProcessDriveSourcesAllowed([], ['hidden'])).rejects.toThrow('hidden')
  })

  it('accepts files beneath a shared fallback root and rejects files outside it', async () => {
    fetchMock.mockImplementation((input: URL | string) => {
      const url = String(input)
      if (url.includes('oauth2.googleapis.com')) {
        return Promise.resolve(new Response(JSON.stringify({ access_token: 'test-token' }), { status: 200 }))
      }
      const parsed = new URL(url)
      if (parsed.searchParams.has('q')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              files: [{ id: 'shared-root', name: 'Shared', mimeType: 'application/vnd.google-apps.folder' }],
            }),
            { status: 200 },
          ),
        )
      }
      const fileId = parsed.pathname.split('/').at(-1)
      const files: Record<string, object> = {
        'shared-root': { id: 'shared-root', name: 'Shared', mimeType: 'application/vnd.google-apps.folder' },
        inside: { id: 'inside', name: 'Inside.pdf', mimeType: 'application/pdf', parents: ['shared-root'] },
        outside: { id: 'outside', name: 'Outside.pdf', mimeType: 'application/pdf', parents: ['other-root'] },
        'other-root': { id: 'other-root', name: 'Other', mimeType: 'application/vnd.google-apps.folder' },
      }
      return Promise.resolve(new Response(JSON.stringify(files[fileId ?? ''] ?? {}), { status: 200 }))
    })

    const { assertProcessDriveSourcesAllowed } = await import('@lib/googleDrive')
    await expect(assertProcessDriveSourcesAllowed([], ['inside'])).resolves.toBeUndefined()
    await expect(assertProcessDriveSourcesAllowed([], ['outside'])).rejects.toThrow(
      'outside the Process source folders',
    )
  })

  it('fails with a clear message when the Drive API request times out', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'test-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockImplementationOnce((_input, init?: RequestInit) => {
        const signal = init?.signal

        return new Promise((_, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
      })

    const { listChildDriveFolders } = await import('@lib/googleDrive')

    const requestPromise = listChildDriveFolders('parent-123')
    const expectation = expect(requestPromise).rejects.toThrow('Google Drive request timed out.')
    await vi.advanceTimersByTimeAsync(15000)

    await expectation
  })
})
