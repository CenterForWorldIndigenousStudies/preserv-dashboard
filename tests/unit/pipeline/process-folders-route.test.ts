import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { session, validate, listChildren, resolve } = vi.hoisted(() => ({
  session: vi.fn().mockResolvedValue({ user: { email: 'operator@example.org' } }),
  validate: vi.fn().mockResolvedValue(undefined),
  listChildren: vi.fn().mockResolvedValue({
    items: [{ id: 'file-2', name: 'Second.pdf', itemType: 'file', parentId: 'root' }],
    nextPageToken: null,
  }),
  resolve: vi.fn().mockResolvedValue([]),
}))

vi.mock('@root/auth', () => ({ getDashboardSession: session }))
vi.mock('@lib/observability', () => ({ logEvent: vi.fn() }))
vi.mock('@lib/googleDrive', () => ({
  listRootDriveFolders: vi.fn().mockResolvedValue([{ id: 'root', name: 'Root' }]),
  listProcessDriveChildren: listChildren,
  assertProcessDriveSourcesAllowed: validate,
  resolveProcessDriveSources: resolve,
}))

import { GET } from '@api/process/folders/route'

describe('Process Drive browser route', () => {
  it('returns the requested child page after validating its parent', async () => {
    const request = new NextRequest('http://localhost/api/process/folders?parentId=root&pageToken=next')
    const response = await GET(request)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      items: [{ id: 'file-2', name: 'Second.pdf', itemType: 'file', parentId: 'root' }],
      nextPageToken: null,
    })
    expect(validate).toHaveBeenCalledWith(['root'], [])
    expect(listChildren).toHaveBeenCalledWith('root', 'next')
  })
})
