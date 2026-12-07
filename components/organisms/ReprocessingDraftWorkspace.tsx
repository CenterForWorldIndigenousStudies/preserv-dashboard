'use client'

import { useEffect, useState, useTransition, type ReactElement } from 'react'
import { Alert, Box, Button as MuiButton, Card, CardContent, Stack, TextField, Typography } from '@mui/material'
import { useRouter } from 'next/navigation'

import { Button } from '@atoms/Button'
import {
  getDefaultReprocessingPipelineConfig,
  getReprocessingDownstreamStages,
  pipelineConfigToReprocessingRequestedStages,
  REPROCESSING_STAGE_OPTIONS,
} from '@lib/reprocessingDrafts'
import {
  BATCH_DRAFT_STAGE_OPTIONS,
  batchDraftPipelineConfigToRequestedStages,
  getBatchDraftDownstreamStages,
  getBatchDraftStageLabel,
  getDefaultBatchDraftPipelineConfig,
} from '@lib/batchDraftPipeline'
import type { ReprocessingDraftDetail } from 'types/reprocessingDrafts'
import { ReprocessingDraftDocumentsTable } from '@organisms/ReprocessingDraftDocumentsTable'
import { BatchDraftForm } from '@molecules/BatchDraftForm'
import { ReprocessingDraftSubmissionSummary } from '@molecules/ReprocessingDraftSubmissionSummary'
import { GoogleDriveFolderTree } from '@molecules/GoogleDriveFolderTree'
import { ProcessSelectedSourcesPanel } from '@molecules/ProcessSelectedSourcesPanel'
import type { DriveFolderOption, DriveSourceOption, DriveSourcePage } from '@lib/googleDrive'
import type { PipelineExecutionRequest, PipelineExecutionFailure } from 'types/pipelineExecution'
import { Modal } from '@organisms/Modal'

export const SUBMIT_LABEL = 'Process batch'
export interface BatchDraftWorkspaceProps {
  initialDraft: ReprocessingDraftDetail | null
  rootFolders?: DriveFolderOption[]
  childFoldersByParent?: Record<string, DriveFolderOption[]>
  childPagesByParent?: Record<string, DriveSourcePage>
  expandedFolderIds?: Record<string, boolean>
  loadingFolderIds?: Record<string, boolean>
  selectedFolders?: Record<string, DriveFolderOption>
  selectedFiles?: Record<string, DriveSourceOption>
  foldersError?: string | null
  onToggleFolderSelection?: (folder: DriveFolderOption) => void
  onToggleFileSelection?: (file: DriveSourceOption) => void
  onToggleFolderExpansion?: (folderId: string) => void
  onLoadMore?: (folderId: string, pageToken: string) => void
  onGoogleDriveExpandedChange?: (expanded: boolean) => void
}

function draftDetailsHaveChanged(
  currentDraft: ReprocessingDraftDetail,
  savedDraft: ReprocessingDraftDetail,
  currentSourceFolderIds: readonly string[],
  currentSourceFileIds: readonly string[],
): boolean {
  return (
    currentDraft.name !== savedDraft.name ||
    (currentDraft.collectionName ?? '') !== (savedDraft.collectionName ?? '') ||
    (currentDraft.collectionNotes ?? '') !== (savedDraft.collectionNotes ?? '') ||
    JSON.stringify(currentDraft.collectionProposal ?? null) !== JSON.stringify(savedDraft.collectionProposal ?? null) ||
    currentDraft.reason !== savedDraft.reason ||
    currentDraft.restartStage !== savedDraft.restartStage ||
    JSON.stringify(currentDraft.requestedStages) !== JSON.stringify(savedDraft.requestedStages) ||
    JSON.stringify(currentDraft.pipelineConfig) !== JSON.stringify(savedDraft.pipelineConfig) ||
    JSON.stringify(currentSourceFolderIds) !== JSON.stringify(savedDraft.sourceFolderIds ?? []) ||
    JSON.stringify(currentSourceFileIds) !== JSON.stringify(savedDraft.sourceFileIds ?? [])
  )
}

// This component intentionally coordinates the form, source controls, draft mutations, and submission state.
// Keep those transitions together so the draft cannot be submitted with stale source or stage state.
// eslint-disable-next-line complexity -- The workspace coordinates several related draft transitions.
export function BatchDraftWorkspace({
  initialDraft,
  rootFolders = [],
  childFoldersByParent = {},
  childPagesByParent,
  expandedFolderIds = {},
  loadingFolderIds = {},
  selectedFolders,
  selectedFiles,
  foldersError = null,
  onToggleFolderSelection,
  onToggleFileSelection,
  onToggleFolderExpansion,
  onLoadMore,
  onGoogleDriveExpandedChange,
}: BatchDraftWorkspaceProps): ReactElement | null {
  const router = useRouter()
  const [draft, setDraft] = useState(initialDraft)
  const [savedDraft, setSavedDraft] = useState(initialDraft)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [collectionConflict, setCollectionConflict] =
    useState<PipelineExecutionFailure['collectionConflict']>(undefined)
  const [newCollectionName, setNewCollectionName] = useState('')
  const [googleDriveExpanded, setGoogleDriveExpanded] = useState(true)

  useEffect(() => {
    setDraft(initialDraft)
    setSavedDraft(initialDraft)
  }, [initialDraft])

  if (!draft) {
    return null
  }
  const currentDraft = draft
  const selectedFolderList = selectedFolders ? Object.values(selectedFolders) : []
  const selectedFileList = selectedFiles ? Object.values(selectedFiles) : []
  const currentSourceFolderIds = selectedFolders
    ? Object.keys(selectedFolders)
    : [...(currentDraft.sourceFolderIds ?? [])]
  const currentSourceFileIds = selectedFiles ? Object.keys(selectedFiles) : [...(currentDraft.sourceFileIds ?? [])]
  const effectiveExecutionMode =
    currentSourceFolderIds.length || currentSourceFileIds.length
      ? 'normal'
      : (currentDraft.executionMode ?? 'reprocess')

  function updateDraftField<
    Field extends keyof Pick<
      ReprocessingDraftDetail,
      | 'name'
      | 'collectionName'
      | 'collectionNotes'
      | 'collectionProposal'
      | 'restartStage'
      | 'requestedStages'
      | 'reason'
    >,
  >(field: Field, value: Pick<ReprocessingDraftDetail, Field>[Field]): void {
    setDraft((current) => (current ? { ...current, [field]: value } : current))
  }

  function saveDraft(): void {
    startTransition(() => {
      void (async () => {
        const { updateBatchDraftAction } = await import('@actions/batchDrafts')
        const sourceFolderIds = selectedFolders
          ? Object.keys(selectedFolders)
          : [...(currentDraft.sourceFolderIds ?? [])]
        const sourceFileIds = currentSourceFileIds
        const result = await updateBatchDraftAction({
          batchId: currentDraft.id,
          name: currentDraft.name,
          collectionName: currentDraft.collectionName ?? undefined,
          collectionProposal: currentDraft.collectionProposal,
          collectionNotes: currentDraft.collectionNotes ?? undefined,
          restartStage: currentDraft.restartStage,
          requestedStages: currentDraft.requestedStages,
          pipelineConfig: currentDraft.pipelineConfig,
          sourceFolderIds,
          sourceFileIds,
          executionMode: effectiveExecutionMode,
          sourceDocumentIds: currentDraft.documents.map((document) => document.id),
          reason: currentDraft.reason,
        })
        if (!result.ok) {
          setError(result.error)
          return
        }
        setError(null)
        const savedValue: ReprocessingDraftDetail = {
          ...currentDraft,
          sourceFolderIds: currentSourceFolderIds,
          sourceFileIds,
          executionMode: effectiveExecutionMode,
          pipelineConfig: currentDraft.pipelineConfig
            ? { ...currentDraft.pipelineConfig, sourceFolderIds: currentSourceFolderIds, sourceFileIds }
            : currentDraft.pipelineConfig,
        }
        setDraft(savedValue)
        setSavedDraft(savedValue)
        setMessage('Draft saved.')
        router.refresh()
      })().catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : 'The draft could not be saved.'),
      )
    })
  }

  function removeDocument(documentId: string): void {
    startTransition(() => {
      void (async () => {
        const { removeDocumentFromBatchDraftAction } = await import('@actions/batchDrafts')
        const result = await removeDocumentFromBatchDraftAction(currentDraft.id, documentId)
        if (!result.ok) {
          setError(result.error)
          return
        }
        setDraft((current) =>
          current
            ? {
                ...current,
                documents: current.documents.filter((document) => document.id !== documentId),
                documentCount: Math.max(current.documentCount - 1, 0),
              }
            : current,
        )
        setMessage('Document removed from the draft.')
      })().catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : 'The document could not be removed.'),
      )
    })
  }

  function archiveDraft(): void {
    startTransition(() => {
      void (async () => {
        const { archiveBatchDraftAction } = await import('@actions/batchDrafts')
        const result = await archiveBatchDraftAction(currentDraft.id)
        if (!result.ok) {
          setError(result.error)
          return
        }
        router.push('/process-documents')
        router.refresh()
      })().catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : 'The draft could not be archived.'),
      )
    })
  }

  function submitDraft(collectionResolution?: PipelineExecutionRequest['collectionResolution']): void {
    startTransition(() => {
      void (async () => {
        const { requestPipelineExecution } = await import('@actions/pipelineExecution')
        const executionMode = effectiveExecutionMode
        const result = await requestPipelineExecution({
          mode: executionMode,
          batchId: currentDraft.id,
          draftBatchId: currentDraft.id,
          restartStage: currentDraft.restartStage,
          requestedStages: currentDraft.requestedStages,
          pipelineConfig: currentDraft.pipelineConfig,
          reason: currentDraft.reason,
          collection: currentDraft.collectionName
            ? { name: currentDraft.collectionName, notes: currentDraft.collectionNotes }
            : undefined,
          collectionResolution,
        })
        if (!result.ok) {
          if (result.collectionConflict) {
            setCollectionConflict(result.collectionConflict)
            setNewCollectionName('')
          }
          setError(result.error)
          return
        }
        setCollectionConflict(undefined)
        setMessage('Draft submitted and queued for processing.')
        router.refresh()
      })().catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : 'The draft could not be submitted.'),
      )
    })
  }

  const hasUnsavedChanges =
    savedDraft !== null &&
    draftDetailsHaveChanged(currentDraft, savedDraft, currentSourceFolderIds, currentSourceFileIds)
  const hasValidDraftDetails = Boolean(currentDraft.name.trim() && currentDraft.reason.trim())
  const canSave = Boolean(hasUnsavedChanges && hasValidDraftDetails)
  const hasSources =
    currentDraft.documents.length > 0 || currentSourceFolderIds.length > 0 || currentSourceFileIds.length > 0
  const canSubmit = hasValidDraftDetails && hasSources && !hasUnsavedChanges && !isPending

  return (
    <Card component={'section'} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 4 }}>
      <CardContent>
        <Stack spacing={3}>
          <Box>
            <Typography variant={'overline'} color={'primary'}>
              {'Batch cart'}
            </Typography>
            <Typography component={'h2'} variant={'h5'}>
              {currentDraft.name}
            </Typography>
            <Typography variant={'body2'} color={'text.secondary'} sx={{ mt: 1 }}>
              {effectiveExecutionMode === 'normal'
                ? currentDraft.restartStage === 'data_ingester'
                  ? 'Data Ingester runs first. Edit the batch details and selected stages before submission.'
                  : `Data Ingester runs first, then ${getBatchDraftStageLabel(currentDraft.restartStage)} and the selected stages. Edit the batch details before submission.`
                : `Start at ${getBatchDraftStageLabel(currentDraft.restartStage)} and choose the stages to run. Edit the batch details before submission.`}
            </Typography>
            {effectiveExecutionMode === 'normal' && currentDraft.executionMode === 'reprocess' ? (
              <Alert severity={'info'} sx={{ mt: 1 }}>
                {'Adding a Google Drive source runs Data Ingester first, then the selected stages.'}
              </Alert>
            ) : null}
          </Box>
          <BatchDraftForm
            name={currentDraft.name}
            collectionName={currentDraft.collectionName ?? ''}
            collectionProposal={currentDraft.collectionProposal}
            startStage={currentDraft.restartStage}
            requestedStages={currentDraft.requestedStages}
            pipelineConfig={currentDraft.pipelineConfig}
            reason={currentDraft.reason}
            isSubmitting={isPending}
            canSubmit={canSave}
            error={error}
            onNameChange={(value) => updateDraftField('name', value)}
            onCollectionNameChange={(value) =>
              setDraft((current) => (current ? { ...current, collectionName: value, collectionNotes: null } : current))
            }
            onCollectionProposalChange={(proposal) => updateDraftField('collectionProposal', proposal)}
            onStartStageChange={(value) => updateDraftField('restartStage', value)}
            onRequestedStagesChange={(value) => updateDraftField('requestedStages', value)}
            onPipelineConfigChange={(config) => {
              setDraft((current) =>
                current
                  ? {
                      ...current,
                      pipelineConfig: config,
                      requestedStages:
                        effectiveExecutionMode === 'normal'
                          ? batchDraftPipelineConfigToRequestedStages(config)
                          : pipelineConfigToReprocessingRequestedStages(config),
                    }
                  : current,
              )
            }}
            onReasonChange={(value) => updateDraftField('reason', value)}
            onSubmit={saveDraft}
            submitLabel={'Save draft'}
            stageOptions={effectiveExecutionMode === 'normal' ? BATCH_DRAFT_STAGE_OPTIONS : REPROCESSING_STAGE_OPTIONS}
            getDownstreamStages={
              effectiveExecutionMode === 'normal' ? getBatchDraftDownstreamStages : getReprocessingDownstreamStages
            }
            getDefaultPipelineConfig={
              effectiveExecutionMode === 'normal'
                ? getDefaultBatchDraftPipelineConfig
                : getDefaultReprocessingPipelineConfig
            }
            getRequestedStages={
              effectiveExecutionMode === 'normal'
                ? batchDraftPipelineConfigToRequestedStages
                : pipelineConfigToReprocessingRequestedStages
            }
            showNormalizationPasses
          />
          {currentDraft.documents.length > 0 ? (
            <ReprocessingDraftDocumentsTable
              documents={currentDraft.documents}
              disabled={isPending}
              onRemove={removeDocument}
            />
          ) : null}
          {selectedFolders && selectedFiles && onToggleFolderSelection && onToggleFileSelection ? (
            <ProcessSelectedSourcesPanel
              folders={selectedFolderList}
              files={selectedFileList}
              onRemoveFolder={onToggleFolderSelection}
              onRemoveFile={onToggleFileSelection}
            />
          ) : null}
          {selectedFolders && onToggleFolderSelection && onToggleFolderExpansion ? (
            <GoogleDriveFolderTree
              rootFolders={rootFolders}
              childFoldersByParent={childFoldersByParent}
              childPagesByParent={childPagesByParent}
              expandedFolderIds={expandedFolderIds}
              loadingFolderIds={loadingFolderIds}
              selectedFolderIds={selectedFolders}
              selectedFileIds={selectedFiles}
              error={foldersError}
              expanded={googleDriveExpanded}
              onExpandedChange={(expanded) => {
                setGoogleDriveExpanded(expanded)
                onGoogleDriveExpandedChange?.(expanded)
              }}
              onToggleFolderSelection={onToggleFolderSelection}
              onToggleFileSelection={onToggleFileSelection}
              onToggleFolderExpansion={onToggleFolderExpansion}
              onLoadMore={onLoadMore}
            />
          ) : null}
          {!hasSources ? (
            <Alert severity={'warning'}>
              {'Add at least one source folder, file, or document before submitting this draft.'}
            </Alert>
          ) : null}
          <ReprocessingDraftSubmissionSummary
            documentCount={currentDraft.documents.length}
            sourceFolderCount={currentSourceFolderIds.length}
            sourceFileCount={currentSourceFileIds.length}
            startsWithDataIngester={effectiveExecutionMode === 'normal'}
            restartStage={currentDraft.restartStage}
            requestedStages={currentDraft.requestedStages}
            collectionName={currentDraft.collectionName}
            reason={currentDraft.reason}
          />
          {message ? <Alert severity={'success'}>{message}</Alert> : null}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <Button onClick={() => submitDraft()} disabled={!canSubmit} loading={isPending}>
              {SUBMIT_LABEL}
            </Button>
            <MuiButton color={'error'} onClick={archiveDraft} disabled={isPending}>
              {'Discard draft'}
            </MuiButton>
          </Stack>
          <Modal
            open={Boolean(collectionConflict)}
            onClose={() => setCollectionConflict(undefined)}
            title={'Collection conflict'}
            maxWidth={'sm'}
            actions={
              <Stack direction={'row'} spacing={1}>
                <Button onClick={() => setCollectionConflict(undefined)} variant={'ghost'} disabled={isPending}>
                  {'Cancel'}
                </Button>
                <Button
                  onClick={() => {
                    if (collectionConflict)
                      submitDraft({ kind: 'use_existing', collectionId: collectionConflict.existingId })
                  }}
                  disabled={isPending}
                >
                  {'Use existing collection'}
                </Button>
                <Button
                  onClick={() => submitDraft({ kind: 'use_proposal', name: newCollectionName })}
                  disabled={isPending || !newCollectionName.trim()}
                >
                  {'Create proposed collection'}
                </Button>
              </Stack>
            }
          >
            <Stack spacing={2}>
              <Typography>
                {`A collection named "${collectionConflict?.existingName ?? ''}" was created after this batch draft. Choose it, or give your proposed collection a unique name.`}
              </Typography>
              <Typography variant={'body2'}>
                {`Existing: ${collectionConflict?.existingName ?? ''}. Library ID: ${collectionConflict?.existingLibraryId ?? 'none'}. Notes: ${collectionConflict?.existingNotes ?? 'none'}. Qualifiers: ${collectionConflict?.existingQualifiers.join(', ') || 'none'}.`}
              </Typography>
              <Typography variant={'body2'}>
                {`Proposal: ${currentDraft.collectionProposal?.name ?? ''}. Library ID: ${currentDraft.collectionProposal?.fedoraNodeId ?? 'none'}. Notes: ${currentDraft.collectionProposal?.notes ?? 'none'}. Qualifiers: ${currentDraft.collectionProposal?.qualifierNames.join(', ') || 'none'}.`}
              </Typography>
              <TextField
                label={'Unique name for proposed collection'}
                value={newCollectionName}
                onChange={(event) => setNewCollectionName(event.target.value)}
                fullWidth
              />
              {error ? <Alert severity={'error'}>{error}</Alert> : null}
            </Stack>
          </Modal>
        </Stack>
      </CardContent>
    </Card>
  )
}

export const ReprocessingDraftWorkspace = BatchDraftWorkspace
