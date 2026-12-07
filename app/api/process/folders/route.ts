import { NextRequest, NextResponse } from 'next/server'

import { getDashboardSession } from '@root/auth'
import {
  assertProcessDriveSourcesAllowed,
  listProcessDriveChildren,
  listRootDriveFolders,
  resolveProcessDriveSources,
} from '@lib/googleDrive'
import { logEvent } from '@lib/observability'

export const dynamic = 'force-dynamic'
export const preferredRegion = 'sfo1'

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getDashboardSession()
  const userEmail = session?.user?.email?.trim()
  if (!userEmail) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
  }

  try {
    const selectedIds = request.nextUrl.searchParams.getAll('selectedId').map((id) => id.trim()).filter(Boolean)
    if (selectedIds.length > 0) {
      const items = await resolveProcessDriveSources(selectedIds)
      await assertProcessDriveSourcesAllowed(
        items.filter((item) => item.itemType === 'folder').map((item) => item.id),
        items.filter((item) => item.itemType === 'file').map((item) => item.id),
      )
      return NextResponse.json({ items })
    }

    const parentId = request.nextUrl.searchParams.get('parentId')?.trim()
    if (parentId) {
      logEvent('debug', 'folder_browser_children_requested', {
        parentId,
        userEmail,
      })
      await assertProcessDriveSourcesAllowed([parentId], [])
      const pageToken = request.nextUrl.searchParams.get('pageToken')?.trim()
      const page = await listProcessDriveChildren(parentId, pageToken || undefined)
      return NextResponse.json(page)
    }

    logEvent('debug', 'folder_browser_root_requested', { userEmail })
    const folders = await listRootDriveFolders()
    return NextResponse.json({ folders })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load Google Drive folders.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
