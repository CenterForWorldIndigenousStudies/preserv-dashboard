import { createHash } from 'node:crypto'

import { db } from '@lib/db'
import { finalizePipelineReadinessIfDue } from '@lib/pipelineTriggers'
import {
  getProcessBatchStatus,
  markProcessStageCallbackReceived,
  recordMetadataExtractorCompletion,
} from '@lib/processBatches'
import type { Prisma } from '@lib/prisma/generated/client'
import type { ParsedPipelineCallbackBody } from '@lib/pipelineCallbacks'
import type { PipelineCallbackBody } from 'types/pipelineContracts'

export class CallbackIdentityConflict extends Error {}

type JsonRecord = Record<string, unknown>
type CallbackEnvelope = {
  identity: JsonRecord
  body: unknown
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function asRecord(value: unknown): JsonRecord {
  return isRecord(value) ? value : {}
}

function parseRecord(value: string): JsonRecord {
  const parsed: unknown = JSON.parse(value) as unknown
  if (!isRecord(parsed)) throw new CallbackIdentityConflict('Saved callback state is malformed.')
  return parsed
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    )
  }
  return value
}

function fingerprint(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(value)))
    .digest('hex')
}

function parseEnvelope(value: unknown): JsonRecord {
  let parsed = value
  if (typeof parsed === 'string') parsed = JSON.parse(parsed) as unknown
  if (!isRecord(parsed)) throw new CallbackIdentityConflict('Saved callback envelope is malformed.')
  return parsed
}

function validateEnvelope(
  queueItem: { id: string; batch_id: string; stage: string; callback_delivery: unknown },
  parsed: ParsedPipelineCallbackBody,
  body: PipelineCallbackBody,
): CallbackEnvelope {
  const allowedActions = ['metadata_extractor', 'metadata_extractor_openai_batch_status', 'metadata_extractor_wave_two']
  if (queueItem.batch_id !== parsed.batchId || !allowedActions.includes(queueItem.stage)) {
    throw new CallbackIdentityConflict('Callback execution identity does not match a queued metadata extraction.')
  }
  const envelope = parseEnvelope(queueItem.callback_delivery)
  const identity = asRecord(envelope.identity)
  if (
    envelope.schema_version !== 1 ||
    identity.stage !== queueItem.stage ||
    identity.batch_id !== parsed.batchId ||
    parsed.stage !== 'metadata_extractor' ||
    identity.request_id !== parsed.requestId ||
    identity.operation_id !== parsed.operationId ||
    identity.queue_item_id !== parsed.queueItemId ||
    fingerprint(envelope.body) !== fingerprint(body)
  ) {
    throw new CallbackIdentityConflict('Callback body does not match the saved delivery envelope.')
  }
  return { identity, body: envelope.body }
}

function getExecutionIdentityKey(queueItemStage: string, parsed: ParsedPipelineCallbackBody): string {
  return [queueItemStage, parsed.queueItemId, parsed.requestId, parsed.operationId].join(':')
}

function hasConflictingReceipt(callback: JsonRecord, identityKey: string, bodyFingerprint: string): boolean {
  const receipt = asRecord(asRecord(callback.completedReceipts)[identityKey])
  if (!receipt.fingerprint) return false
  if (receipt.fingerprint !== bodyFingerprint) {
    throw new CallbackIdentityConflict('Callback identity was reused with different content.')
  }
  return true
}

function isStaleExecution(stage: JsonRecord, parsed: ParsedPipelineCallbackBody, queueAction: string): boolean {
  const latestRequestIds = asRecord(asRecord(stage.callback).latestRequestIds)
  const latestRequestId = latestRequestIds[queueAction]
  return Boolean(
    (queueAction === 'metadata_extractor' && stage.requestId && stage.requestId !== parsed.requestId) ||
    (typeof latestRequestId === 'string' && latestRequestId !== parsed.requestId) ||
    (stage.operationId && stage.operationId !== parsed.operationId),
  )
}

function isOpenAiBatchConfigured(details: JsonRecord): boolean {
  const metadataExtractor = asRecord(details.metadataExtractor)
  const pipeline = asRecord(details.pipeline)
  const config = asRecord(pipeline.config)
  const extraction = asRecord(config.metadataExtraction)
  const legacyConfig = asRecord(details.pipelineConfig)
  const legacyExtraction = asRecord(legacyConfig.metadataExtraction)
  return (
    metadataExtractor.mode === 'openai_batch' ||
    extraction.mode === 'openai_batch' ||
    legacyExtraction.mode === 'openai_batch'
  )
}

async function recordDirectCompletion(
  tx: Prisma.TransactionClient,
  queueItem: { payload: unknown },
  body: PipelineCallbackBody,
  parsed: ParsedPipelineCallbackBody,
): Promise<void> {
  const payload = asRecord(queueItem.payload)
  const metadataBody = body as PipelineCallbackBody & {
    processed_count?: unknown
    extracted_count?: unknown
    failed_count?: unknown
  }
  const initiatedAt = typeof payload.initiated_at === 'string' ? payload.initiated_at : new Date().toISOString()
  await recordMetadataExtractorCompletion(
    parsed.batchId,
    {
      requestId: parsed.requestId,
      initiatedAt,
      completedAt: new Date().toISOString(),
      processedCount: typeof metadataBody.processed_count === 'number' ? metadataBody.processed_count : 0,
      extractedCount: typeof metadataBody.extracted_count === 'number' ? metadataBody.extracted_count : 0,
      failedCount: typeof metadataBody.failed_count === 'number' ? metadataBody.failed_count : 0,
    },
    tx,
  )
}

async function applyCallbackState(
  tx: Prisma.TransactionClient,
  queueItem: { stage: string; payload: unknown },
  parsed: ParsedPipelineCallbackBody,
  body: PipelineCallbackBody,
  details: JsonRecord,
): Promise<void> {
  if (queueItem.stage === 'metadata_extractor' && !isOpenAiBatchConfigured(details)) {
    await recordDirectCompletion(tx, queueItem, body, parsed)
  }
  const status = await getProcessBatchStatus(parsed.batchId, tx)
  if (!status) throw new Error(`Batch ${parsed.batchId} disappeared while applying its callback.`)
  if (
    queueItem.stage === 'metadata_extractor_openai_batch_status' &&
    !['completed', 'completed_with_failures'].includes(status.metadataExtractor?.openaiBatchWave1?.status ?? '')
  ) {
    return
  }
  await markProcessStageCallbackReceived(parsed.batchId, 'metadata_extractor', Math.floor(Date.now() / 1000), tx)
  await finalizePipelineReadinessIfDue(status, tx)
}

async function persistCompletedReceipt(
  tx: Prisma.TransactionClient,
  batchId: string,
  identityKey: string,
  bodyFingerprint: string,
  receivedAt: number,
): Promise<void> {
  const finalized = await tx.batches.findUnique({ where: { id: batchId }, select: { processing_details: true } })
  if (!finalized) throw new Error(`Batch ${batchId} disappeared after readiness finalization.`)
  const next = parseRecord(finalized.processing_details || '{}')
  const stage = asRecord(next.metadataExtractor)
  const callback = asRecord(stage.callback)
  const receipts = asRecord(callback.completedReceipts)
  next.metadataExtractor = {
    ...stage,
    callback: {
      ...callback,
      completedReceipts: {
        ...receipts,
        [identityKey]: { fingerprint: bodyFingerprint, receivedAt, completedAt: new Date().toISOString() },
      },
    },
  }
  await tx.batches.update({ where: { id: batchId }, data: { processing_details: JSON.stringify(next) } })
}

async function applyInTransaction(
  tx: Prisma.TransactionClient,
  body: PipelineCallbackBody,
  parsed: ParsedPipelineCallbackBody,
): Promise<'applied' | 'duplicate' | 'stale'> {
  await tx.$queryRaw`SELECT id FROM batches WHERE id = ${parsed.batchId} FOR UPDATE`
  const batch = await tx.batches.findUnique({
    where: { id: parsed.batchId },
    select: { id: true, processing_details: true },
  })
  const queueItem = parsed.queueItemId
    ? await tx.pipeline_queue_items.findUnique({ where: { id: parsed.queueItemId } })
    : null
  if (!batch || !queueItem || queueItem.batch_id !== parsed.batchId) {
    throw new CallbackIdentityConflict('Callback execution identity does not match a queued metadata extraction.')
  }
  validateEnvelope(queueItem, parsed, body)

  const details = parseRecord(batch.processing_details || '{}')
  const stage = asRecord(details.metadataExtractor)
  const callback = asRecord(stage.callback)
  const identityKey = getExecutionIdentityKey(queueItem.stage, parsed)
  const bodyFingerprint = fingerprint(body)
  if (hasConflictingReceipt(callback, identityKey, bodyFingerprint)) return 'duplicate'
  if (isStaleExecution(stage, parsed, queueItem.stage)) return 'stale'

  await applyCallbackState(tx, queueItem, parsed, body, details)
  await persistCompletedReceipt(tx, parsed.batchId, identityKey, bodyFingerprint, Math.floor(Date.now() / 1000))
  return 'applied'
}

export async function applyMetadataCallbackCompletion(args: {
  body: PipelineCallbackBody
  parsed: ParsedPipelineCallbackBody
}): Promise<'applied' | 'duplicate' | 'stale'> {
  if (!args.parsed.queueItemId) {
    throw new CallbackIdentityConflict('Durable metadata callbacks require queue_item_id.')
  }
  return db.$transaction((tx) => applyInTransaction(tx, args.body, args.parsed), { timeout: 30_000 })
}
