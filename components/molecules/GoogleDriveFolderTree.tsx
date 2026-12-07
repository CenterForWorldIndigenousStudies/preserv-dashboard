import { useState, type ReactElement } from 'react'
import { Alert, Box, List, ListItem, Stack } from '@mui/material'

import { Button } from '@atoms/Button'
import { AccordionPanel } from '@molecules/AccordionPanel'
import {
  DriveSourceCard,
  DriveSourceSectionHeading,
  DriveSourceSelectionRow,
} from '@molecules/DriveSourceSelectionParts'
import type { DriveFolderOption, DriveSourceOption, DriveSourcePage } from '@lib/googleDrive'

interface GoogleDriveFolderTreeProps {
  title?: string
  description?: string
  rootFolders: DriveFolderOption[]
  childFoldersByParent?: Record<string, DriveFolderOption[]>
  childPagesByParent?: Record<string, DriveSourcePage>
  expandedFolderIds: Record<string, boolean>
  selectedFolderIds: Record<string, DriveFolderOption>
  selectedFileIds?: Record<string, DriveSourceOption>
  loadingFolderIds?: Record<string, boolean>
  error: string | null
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  onToggleFolderSelection: (folder: DriveFolderOption) => void
  onToggleFolderExpansion: (folderId: string) => void
  onToggleFileSelection?: (file: DriveSourceOption) => void
  onLoadMore?: (folderId: string, pageToken: string) => void
}

const DEFAULT_DESCRIPTION =
  'Select folders recursively or choose individual files from the shared Google Drive workspace.'
export const DEFAULT_TITLE = 'Browse Google Drive files and folders'

interface BranchProps {
  folder: DriveSourceOption
  depth: number
  inheritedSelection: boolean
  childPagesByParent: Record<string, DriveSourcePage>
  expandedFolderIds: Record<string, boolean>
  selectedFolderIds: Record<string, DriveFolderOption>
  selectedFileIds: Record<string, DriveSourceOption>
  loadingFolderIds: Record<string, boolean>
  onToggleFolderSelection: (folder: DriveFolderOption) => void
  onToggleFolderExpansion: (folderId: string) => void
  onToggleFileSelection?: (file: DriveSourceOption) => void
  onLoadMore?: (folderId: string, pageToken: string) => void
}

function FolderBranch(props: BranchProps): ReactElement {
  const {
    folder,
    depth,
    inheritedSelection,
    childPagesByParent,
    expandedFolderIds,
    selectedFolderIds,
    selectedFileIds,
    loadingFolderIds,
    onToggleFolderSelection,
    onToggleFolderExpansion,
    onToggleFileSelection,
    onLoadMore,
  } = props
  const selected = !!selectedFolderIds[folder.id]
  const expanded = !!expandedFolderIds[folder.id]
  const page = childPagesByParent[folder.id]
  const covered = inheritedSelection || selected

  return (
    <Box sx={{ pl: depth ? 2 : 0, borderLeft: depth ? '1px solid' : undefined, borderColor: 'divider' }}>
      <DriveSourceSelectionRow
        name={folder.name}
        caption={`Folder · ${folder.id}`}
        checked={covered}
        disabled={inheritedSelection}
        onToggle={() => onToggleFolderSelection(folder)}
        leadingAction={
          <Button type={'button'} variant={'secondary'} size={'sm'} onClick={() => onToggleFolderExpansion(folder.id)}>
            {expanded ? 'Hide' : 'Browse'}
          </Button>
        }
        helperText={inheritedSelection ? 'Included by selected folder' : undefined}
      />
      {expanded ? (
        <List dense disablePadding>
          {loadingFolderIds[folder.id] ? <ListItem>{'Loading files and folders…'}</ListItem> : null}
          {page && page.items.length === 0 && !loadingFolderIds[folder.id] ? (
            <ListItem>{'No files or folders here.'}</ListItem>
          ) : null}
          {page?.items.map((item) =>
            item.itemType === 'folder' ? (
              <ListItem key={item.id} disableGutters sx={{ display: 'block' }}>
                <FolderBranch {...props} folder={item} depth={depth + 1} inheritedSelection={covered} />
              </ListItem>
            ) : (
              <ListItem key={item.id} disableGutters sx={{ pl: 2 * (depth + 1) }}>
                <DriveSourceSelectionRow
                  name={item.name}
                  caption={`File · ${item.id}`}
                  checked={covered || !!selectedFileIds[item.id]}
                  disabled={covered}
                  onToggle={() => onToggleFileSelection?.(item)}
                  helperText={covered ? 'Included by selected folder' : undefined}
                />
              </ListItem>
            ),
          )}
          {page?.nextPageToken ? (
            <ListItem disableGutters sx={{ pl: 2 * (depth + 1) }}>
              <Button
                type={'button'}
                variant={'secondary'}
                size={'sm'}
                onClick={() => {
                  if (page.nextPageToken) onLoadMore?.(folder.id, page.nextPageToken)
                }}
              >
                {'Load more'}
              </Button>
            </ListItem>
          ) : null}
        </List>
      ) : null}
    </Box>
  )
}

export function GoogleDriveFolderTree({
  title = DEFAULT_TITLE,
  description = DEFAULT_DESCRIPTION,
  rootFolders,
  childFoldersByParent = {},
  childPagesByParent,
  expandedFolderIds,
  selectedFolderIds,
  selectedFileIds = {},
  loadingFolderIds = {},
  error,
  expanded,
  onExpandedChange,
  onToggleFolderSelection,
  onToggleFolderExpansion,
  onToggleFileSelection,
  onLoadMore,
}: GoogleDriveFolderTreeProps): ReactElement {
  const [internalExpanded, setInternalExpanded] = useState(true)
  const isExpanded = expanded ?? internalExpanded

  function handleExpandedChange(nextExpanded: boolean): void {
    if (expanded === undefined) {
      setInternalExpanded(nextExpanded)
    }
    onExpandedChange?.(nextExpanded)
  }

  const pages =
    childPagesByParent ??
    Object.fromEntries(
      Object.entries(childFoldersByParent).map(([id, folders]) => [
        id,
        {
          items: folders.map((folder) => ({ ...folder, itemType: 'folder' as const, parentId: id })),
          nextPageToken: null,
        },
      ]),
    )

  return (
    <AccordionPanel
      expanded={isExpanded}
      onChange={(_, nextExpanded) => handleExpandedChange(nextExpanded)}
      summary={<DriveSourceSectionHeading eyebrow={'Google Drive'} title={title} description={description} />}
    >
      <Stack spacing={2.5}>
        {error ? <Alert severity={'error'}>{error}</Alert> : null}

        <Stack spacing={1.5}>
          {rootFolders.map((folder) => (
            <DriveSourceCard key={folder.id}>
              <FolderBranch
                folder={{ ...folder, itemType: 'folder', parentId: null }}
                depth={0}
                inheritedSelection={false}
                childPagesByParent={pages}
                expandedFolderIds={expandedFolderIds}
                selectedFolderIds={selectedFolderIds}
                selectedFileIds={selectedFileIds}
                onToggleFolderSelection={onToggleFolderSelection}
                loadingFolderIds={loadingFolderIds}
                onToggleFolderExpansion={onToggleFolderExpansion}
                onToggleFileSelection={onToggleFileSelection}
                onLoadMore={onLoadMore}
              />
            </DriveSourceCard>
          ))}
        </Stack>
      </Stack>
    </AccordionPanel>
  )
}
