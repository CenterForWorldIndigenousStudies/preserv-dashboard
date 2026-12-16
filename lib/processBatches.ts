import { db } from '@lib/db'
import { GENERATED_BATCH_LIFECYCLE_STATUSES } from '@constants/generated/batchLifecycleStatuses'
import { ROLLBACK_IN_PROGRESS_BATCH_LIFECYCLE_STATUSES, getBatchPublicationState } from '@lib/batchLifecycle'
import { toBatchProperties } from '@lib/batchProperties'
import { normalizeProcessBatchDetails, parseProcessingDetails, resolveStageDetailKey } from '@lib/pipelineNormalization'
import { parsePipelineConfig, pipelineConfigToRequestedStages, type PipelineConfig } from '@lib/pipelineConfig'
import type { Prisma, PrismaClient } from '@lib/prisma/generated/client'
import type {
  CallbackStageKey,
  ProcessBatchStatus,
  RawProcessBatchDetails,
  RawProcessStageDetails,
} from 'types/pipelineContracts'

export type { ProcessBatchStatus, ProcessStageStatus } from 'types/pipelineContracts'

type SelectedBatchFields = {
  id: string
  name: string | null
  started_by: string | null
  created_at: Date | null
  started_at: Date | null
  processing_details: string | null
  lifecycle_status: string
  publication_target: string
  batch_rollbacks: {
    status: string
    restored_count: number
    deleted_count: number
    cancelled_count: number
    conflict_count: number
    failed_count: number
    last_failure: string | null
  } | null
}

function normalizeText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return value ?? null
  }

  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

function toIsoString(value: Date | null): string | null {
  return value?.toISOString() ?? null
}

type ProcessBatchDbClient = PrismaClient | Prisma.TransactionClient

export type MetadataExtractorCallbackAction = 'metadata_extractor_openai_batch_status' | 'metadata_extractor_wave_two'

async function updateLatestMetadataCallbackRequest(
  batchId: string,
  action: MetadataExtractorCallbackAction,
  nextRequestId: string | null,
  expectedCurrentRequestId?: string,
): Promise<{ previousRequestId: string | null; updated: boolean }> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM batches WHERE id = ${batchId} FOR UPDATE`
    const batch = await tx.batches.findUnique({ where: { id: batchId }, select: { processing_details: true } })
    if (!batch) throw new Error(`Batch ${batchId} was not found`)

    const details = parseProcessingDetails(batch.processing_details)
    const stage = details.metadataExtractor ?? {}
    const callback = stage.callback ?? {}
    const latestRequestIds = callback.latestRequestIds ?? {}
    const currentRequestId = latestRequestIds[action] ?? null
    if (expectedCurrentRequestId !== undefined && currentRequestId !== expectedCurrentRequestId) {
      return { previousRequestId: currentRequestId, updated: false }
    }

    const nextLatestRequestIds = { ...latestRequestIds }
    if (nextRequestId === null) delete nextLatestRequestIds[action]
    else nextLatestRequestIds[action] = nextRequestId
    await tx.batches.update({
      where: { id: batchId },
      data: {
        processing_details: JSON.stringify({
          ...details,
          metadataExtractor: {
            ...stage,
            callback: { ...callback, latestRequestIds: nextLatestRequestIds },
          },
        }),
      },
    })
    return { previousRequestId: currentRequestId, updated: true }
  })
}

export async function registerMetadataExtractorCallbackRequest(
  batchId: string,
  action: MetadataExtractorCallbackAction,
  requestId: string,
): Promise<string | null> {
  const result = await updateLatestMetadataCallbackRequest(batchId, action, requestId)
  return result.previousRequestId
}

export async function rollbackMetadataExtractorCallbackRequest(
  batchId: string,
  action: MetadataExtractorCallbackAction,
  requestId: string,
  previousRequestId: string | null,
): Promise<void> {
  await updateLatestMetadataCallbackRequest(batchId, action, previousRequestId, requestId)
}

async function hasManualEditAfterStart(startedAt: Date | null, client: ProcessBatchDbClient = db): Promise<boolean> {
  if (!startedAt) {
    return false
  }

  const edit = await client.edit_history.findFirst({
    where: {
      editor_email: { not: null },
      edited_at: { gt: startedAt },
    },
    select: { id: true },
  })

  return edit !== null
}

async function toProcessBatchStatus(
  batch: SelectedBatchFields,
  client: ProcessBatchDbClient = db,
): Promise<ProcessBatchStatus> {
  const manualEditAfterStart = await hasManualEditAfterStart(batch.started_at, client)
  return buildProcessBatchStatus(batch, manualEditAfterStart)
}

function buildProcessBatchStatus(batch: SelectedBatchFields, manualEditAfterStart: boolean): ProcessBatchStatus {
  const rawDetails = parseProcessingDetails(batch.processing_details)
  const details = normalizeProcessBatchDetails(rawDetails)
  const rollback = batch.batch_rollbacks

  return {
    batchId: batch.id,
    batchName: normalizeText(batch.name),
    startedBy: normalizeText(batch.started_by),
    createdAt: toIsoString(batch.created_at),
    startedAt: batch.started_at instanceof Date ? batch.started_at.toISOString() : batch.started_at,
    pipelineExecutionMode: details.pipelineExecutionMode,
    legacyImportStatus: details.legacyImportStatus,
    lifecycleStatus: batch.lifecycle_status,
    publicationState: getBatchPublicationState(batch.lifecycle_status, details.fedoraIngester?.status),
    publicationTarget: batch.publication_target,
    manualEditAfterStart,
    rollbackStatus: rollback?.status ?? null,
    rollbackFailure: rollback?.last_failure ?? null,
    rollbackCounts: rollback
      ? {
          restored: rollback.restored_count,
          deleted: rollback.deleted_count,
          cancelled: rollback.cancelled_count,
          conflicts: rollback.conflict_count,
          failed: rollback.failed_count,
        }
      : null,
    processingProperties: toBatchProperties(rawDetails),
    ...details,
  }
}

function hasProcessState(batch: ProcessBatchStatus): boolean {
  return (
    batch.pipelineRequestedStages.length > 0 ||
    batch.ingester !== null ||
    batch.documentSplitter !== null ||
    batch.pageRotator !== null ||
    batch.ocrProcessor !== null ||
    batch.contentDedup !== null ||
    batch.metadataExtractor !== null ||
    (batch.fedoraIngester !== null && batch.fedoraIngester !== undefined)
  )
}

const processBatchSelect = {
  id: true,
  name: true,
  started_by: true,
  created_at: true,
  started_at: true,
  processing_details: true,
  lifecycle_status: true,
  publication_target: true,
  batch_rollbacks: {
    select: {
      status: true,
      restored_count: true,
      deleted_count: true,
      cancelled_count: true,
      conflict_count: true,
      failed_count: true,
      last_failure: true,
    },
  },
} as const

export async function getProcessBatchStatuses(limit = 25): Promise<ProcessBatchStatus[]> {
  const batches = await db.batches.findMany({
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: limit,
    select: processBatchSelect,
  })

  const statuses = await Promise.all(batches.map((batch) => toProcessBatchStatus(batch)))
  return statuses.filter(hasProcessState)
}

export async function getProcessBatchStatus(
  batchId: string,
  client: ProcessBatchDbClient = db,
): Promise<ProcessBatchStatus | null> {
  const batch = await client.batches.findUnique({
    where: { id: batchId },
    select: processBatchSelect,
  })

  return batch ? await toProcessBatchStatus(batch, client) : null
}

function withRequestedStages(details: RawProcessBatchDetails, requestedStages: string[]): RawProcessBatchDetails {
  return {
    ...details,
    pipeline: {
      ...(details.pipeline ?? {}),
      requestedStages,
    },
  }
}

export async function setProcessBatchPipelineConfig(batchId: string, pipelineConfig: PipelineConfig): Promise<void> {
  const batch = await db.batches.findUnique({
    where: { id: batchId },
    select: { id: true, processing_details: true },
  })

  if (!batch) {
    throw new Error(`Batch ${batchId} was not found`)
  }

  const details = parseProcessingDetails(batch.processing_details)
  const requestedStages = pipelineConfigToRequestedStages(pipelineConfig)

  await db.batches.update({
    where: { id: batchId },
    data: {
      processing_details: JSON.stringify({
        ...withRequestedStages(details, requestedStages),
        pipeline: {
          ...(details.pipeline ?? {}),
          requestedStages,
          config: pipelineConfig,
        },
      }),
    },
  })
}

export async function getProcessBatchPipelineConfig(batchId: string): Promise<PipelineConfig | null> {
  const batch = await db.batches.findUnique({
    where: { id: batchId },
    select: { id: true, processing_details: true },
  })

  if (!batch) {
    return null
  }

  const details = parseProcessingDetails(batch.processing_details)
  return parsePipelineConfig(details.pipeline?.config)
}

async function updateProcessStageCallbackReceived(
  batchId: string,
  stageKey: CallbackStageKey,
  receivedAt: number | string,
  client: ProcessBatchDbClient = db,
): Promise<void> {
  const batch = await client.batches.findUnique({
    where: { id: batchId },
    select: processBatchSelect,
  })

  if (!batch) {
    throw new Error(`Batch ${batchId} was not found`)
  }

  const details = parseProcessingDetails(batch.processing_details)
  const stageDetailKey = resolveStageDetailKey(details, stageKey)
  const stageDetails = stageDetailKey ? details[stageDetailKey as keyof RawProcessBatchDetails] : null
  if (!stageDetailKey || !stageDetails || typeof stageDetails !== 'object') {
    throw new Error(`Batch ${batchId} does not contain ${stageKey} processing details`)
  }

  const currentStageDetails = stageDetails as RawProcessStageDetails
  const nextDetails: RawProcessBatchDetails = {
    ...details,
    [stageDetailKey]: {
      ...currentStageDetails,
      callback: {
        ...(currentStageDetails.callback ?? {}),
        receivedAt,
      },
    },
  }

  const serializedDetails = JSON.stringify(nextDetails)
  await client.batches.update({
    where: { id: batchId },
    data: { processing_details: serializedDetails },
  })
}

export async function markProcessStageCallbackReceived(
  batchId: string,
  stageKey: CallbackStageKey,
  receivedAt: number | string,
  client: ProcessBatchDbClient = db,
): Promise<void> {
  await updateProcessStageCallbackReceived(batchId, stageKey, receivedAt, client)
}

export async function markProcessBatchComplete(batchId: string, client: ProcessBatchDbClient = db): Promise<void> {
  await client.batches.updateMany({
    where: {
      id: batchId,
      lifecycle_status: {
        in: [GENERATED_BATCH_LIFECYCLE_STATUSES.QUEUED, GENERATED_BATCH_LIFECYCLE_STATUSES.RUNNING],
      },
    },
    data: {
      lifecycle_status: GENERATED_BATCH_LIFECYCLE_STATUSES.COMPLETE,
      updated_at: new Date(),
    },
  })
}

export interface ProcessStageFailureArgs {
  requestId: string
  operationId: string
  executionMode: string
  errorType: string
  errorMessage: string
  receivedAt: number | string
}

export async function recordProcessStageFailure(
  batchId: string,
  stageKey: CallbackStageKey,
  { requestId, operationId, executionMode, errorType, errorMessage, receivedAt }: ProcessStageFailureArgs,
): Promise<void> {
  const batch = await db.batches.findUnique({
    where: { id: batchId },
    select: processBatchSelect,
  })

  if (!batch) {
    throw new Error(`Batch ${batchId} was not found`)
  }

  const details = parseProcessingDetails(batch.processing_details)
  const stageDetailKey = resolveStageDetailKey(details, stageKey)
  if (!stageDetailKey) {
    throw new Error(`Batch ${batchId} does not contain ${stageKey} processing details`)
  }

  const currentStage = details[stageDetailKey as keyof RawProcessBatchDetails]
  const currentStageDetails =
    currentStage && typeof currentStage === 'object' ? (currentStage as RawProcessStageDetails) : {}
  const completedAt = new Date().toISOString()
  const nextDetails: RawProcessBatchDetails = {
    ...details,
    [stageDetailKey]: {
      ...currentStageDetails,
      status: 'failed',
      requestId,
      operationId,
      executionMode,
      error: errorMessage,
      lastTransitionAt: completedAt,
      callback: {
        ...(currentStageDetails.callback ?? {}),
        receivedAt,
        errorType,
        errorMessage,
      },
    },
  }

  await db.batches.update({
    where: { id: batchId },
    data: {
      processing_details: JSON.stringify(nextDetails),
      ...(!ROLLBACK_IN_PROGRESS_BATCH_LIFECYCLE_STATUSES.has(batch.lifecycle_status) &&
      batch.lifecycle_status !== GENERATED_BATCH_LIFECYCLE_STATUSES.PUBLICATION_LOCKED &&
      batch.lifecycle_status !== GENERATED_BATCH_LIFECYCLE_STATUSES.PUBLISHED
        ? { lifecycle_status: GENERATED_BATCH_LIFECYCLE_STATUSES.FAILED }
        : {}),
    },
  })
}

interface MetadataExtractorCompletionArgs {
  requestId: string
  initiatedAt: string
  completedAt: string
  processedCount: number
  extractedCount: number
  failedCount: number
}

function buildCompletionUpdateData(nextDetails: RawProcessBatchDetails): {
  processing_details: string
} {
  const serializedDetails = JSON.stringify(nextDetails)
  return { processing_details: serializedDetails }
}

export async function recordMetadataExtractorCompletion(
  batchId: string,
  { requestId, initiatedAt, completedAt, processedCount, extractedCount, failedCount }: MetadataExtractorCompletionArgs,
  client: ProcessBatchDbClient = db,
): Promise<void> {
  const batch = await client.batches.findUnique({
    where: { id: batchId },
    select: processBatchSelect,
  })

  if (!batch) {
    throw new Error(`Batch ${batchId} was not found`)
  }

  const details = parseProcessingDetails(batch.processing_details)
  const currentStage = details.metadataExtractor
  const currentStageDetails = currentStage && typeof currentStage === 'object' ? currentStage : {}

  const nextDetails: RawProcessBatchDetails = {
    ...details,
    metadataExtractor: {
      ...currentStageDetails,
      status: 'completed',
      requestId,
      requestedByApp: 'preserv-dashboard',
      initiatedAt,
      startedAt: currentStageDetails.startedAt ?? initiatedAt,
      completedAt,
      lastTransitionAt: completedAt,
      processedCount,
      extractedCount,
      failedCount,
      currentPass: 1,
      maxPasses: 1,
      completedPasses: [1],
    },
  }

  await client.batches.update({
    where: { id: batchId },
    data: {
      ...buildCompletionUpdateData(nextDetails),
    },
  })
}
