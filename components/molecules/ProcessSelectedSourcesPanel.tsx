import { useState, type ReactElement } from 'react'
import { Box, List, ListItem, Stack, Typography } from '@mui/material'

import { Button } from '@atoms/Button'
import { AccordionPanel } from '@molecules/AccordionPanel'
import {
  DriveSourceCard,
  DriveSourceSectionHeading,
  DriveSourceSelectionRow,
} from '@molecules/DriveSourceSelectionParts'
import type { DriveFolderOption, DriveSourceOption } from '@lib/googleDrive'

interface ProcessSelectedSourcesPanelProps {
  folders: DriveFolderOption[]
  files: DriveSourceOption[]
  onRemoveFolder: (folder: DriveFolderOption) => void
  onRemoveFile: (file: DriveSourceOption) => void
}

export function ProcessSelectedSourcesPanel({
  folders,
  files,
  onRemoveFolder,
  onRemoveFile,
}: ProcessSelectedSourcesPanelProps): ReactElement {
  const [markedSources, setMarkedSources] = useState<Set<string>>(() => new Set())
  const sources = [
    ...folders.map((folder) => ({
      ...folder,
      type: 'Folder' as const,
      key: `folder:${folder.id}`,
      remove: () => onRemoveFolder(folder),
    })),
    ...files.map((file) => ({
      ...file,
      type: 'File' as const,
      key: `file:${file.id}`,
      remove: () => onRemoveFile(file),
    })),
  ]
  const markedVisibleSources = sources.filter((source) => markedSources.has(source.key))

  function toggleMarkedSource(key: string): void {
    setMarkedSources((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function removeMarkedSources(): void {
    setMarkedSources(new Set())
    for (const source of markedVisibleSources) source.remove()
  }

  return (
    <AccordionPanel
      defaultExpanded
      summary={
        <DriveSourceSectionHeading
          eyebrow={'Selected Sources'}
          title={'Review your sources'}
          description={'Review the files and folders selected for this batch.'}
        />
      }
    >
      <Stack spacing={1.5}>
        <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button
            type={'button'}
            variant={'secondary'}
            size={'sm'}
            disabled={!markedVisibleSources.length}
            onClick={removeMarkedSources}
            aria-label={'Remove selected sources'}
          >
            {'Remove'}
          </Button>
        </Box>
        {sources.length ? (
          <DriveSourceCard>
            <List dense disablePadding>
              {sources.map((source) => (
                <ListItem key={source.key} disableGutters sx={{ py: 0.5 }}>
                  <DriveSourceSelectionRow
                    name={source.name}
                    caption={`${source.type} · ${source.id}`}
                    checked={markedSources.has(source.key)}
                    onToggle={() => toggleMarkedSource(source.key)}
                    ariaLabel={`Select ${source.type.toLowerCase()} ${source.name} for removal`}
                  />
                </ListItem>
              ))}
            </List>
          </DriveSourceCard>
        ) : (
          <Typography variant={'body2'} color={'text.secondary'}>
            {'No folders or files selected yet.'}
          </Typography>
        )}
      </Stack>
    </AccordionPanel>
  )
}
