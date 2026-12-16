import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { db } from '@lib/db'
import { applyMetadataCallbackCompletion } from '@lib/metadataCallbackCompletion'
import * as pipelineTriggers from '@lib/pipelineTriggers'
import { resetTestDatabase, shouldSkipDashboardIntegrationSuite } from '../support/test-db'

const describeDbIntegration = shouldSkipDashboardIntegrationSuite() ? describe.skip : describe

describeDbIntegration('metadata callback delivery (integration)', () => {
  const batchId = '65a6caa0-1f7a-4d23-b2b2-0efefca03290'
  const queueItemId = 'fa6849cb-61e1-4c58-80c8-1b5e4180dc73'
  const startedAt = '2026-12-09T10:00:00.000Z'
  const body = {
    batch_id: batchId,
    request_id: 'request-metadata-callback-1',
    operation_id: 'operation-metadata-callback-1',
    queue_item_id: queueItemId,
    stage: 'metadata_extractor',
    status: 'completed',
    processed_count: 2,
    extracted_count: 2,
    failed_count: 0,
  }

  beforeAll(async () => {
    await resetTestDatabase()
    await db.$connect()
  })

  beforeEach(async () => {
    await db.batches.create({
      data: {
        id: batchId,
        name: 'Metadata Callback Delivery Test',
        lifecycle_status: 'running',
        processing_details: JSON.stringify({
          metadataExtractor: {
            status: 'running',
            requestId: body.request_id,
            operationId: body.operation_id,
            startedAt,
          },
        }),
      },
    })
    await db.pipeline_queue_items.create({
      data: {
        id: queueItemId,
        stage: 'metadata_extractor',
        batch_id: batchId,
        status: 'completed',
        payload: JSON.stringify({
          request_id: body.request_id,
          operation_id: body.operation_id,
          initiated_at: startedAt,
          callback: { url: 'https://dashboard.example.test/callback', token: 'integration-token' },
        }),
        callback_delivery: JSON.stringify({
          schema_version: 1,
          identity: {
            batch_id: batchId,
            stage: 'metadata_extractor',
            queue_item_id: queueItemId,
            request_id: body.request_id,
            operation_id: body.operation_id,
          },
          body,
        }),
      },
    })
  })

  afterEach(async () => {
    await db.pipeline_queue_items.deleteMany({ where: { id: queueItemId } })
    await db.batches.deleteMany({ where: { id: batchId } })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('applies concurrent duplicate receipts once and preserves the original stage start time', async () => {
    const args = {
      body,
      parsed: {
        batchId,
        requestId: body.request_id,
        operationId: body.operation_id,
        queueItemId,
        stage: 'metadata_extractor',
        status: 'completed',
        errorMessage: '',
        idempotencyKey: 'idempotency-metadata-callback-1',
        executionMode: 'normal',
      },
    }
    const results = await Promise.all([
      applyMetadataCallbackCompletion(args),
      applyMetadataCallbackCompletion(args),
    ])

    expect(results.sort()).toEqual(['applied', 'duplicate'])
    const batch = await db.batches.findUnique({ where: { id: batchId } })
    const details = JSON.parse(batch?.processing_details ?? '{}') as {
      metadataExtractor: {
        startedAt: string
        completedAt: string
        processedCount: number
        callback: { receivedAt: number; completedReceipts: Record<string, unknown> }
      }
    }
    expect(details.metadataExtractor.startedAt).toBe(startedAt)
    expect(details.metadataExtractor.completedAt).toBeTruthy()
    expect(details.metadataExtractor.processedCount).toBe(2)
    expect(details.metadataExtractor.callback.receivedAt).toBeTypeOf('number')
    expect(Object.keys(details.metadataExtractor.callback.completedReceipts)).toHaveLength(1)
  })

  it('rolls back completion and receipt when readiness fails', async () => {
    const batch = await db.batches.findUnique({ where: { id: batchId } })
    if (!batch) throw new Error('Integration callback batch was not created.')
    const details = JSON.parse(batch.processing_details) as Record<string, unknown>
    details.pipeline = {
      requestedStages: ['metadata_extractor'],
      config: {
        profileId: 'custom',
        mode: 'custom',
        metadataExtraction: { mode: 'direct' },
        executionPlan: [
          {
            id: 'metadata-extractor-only',
            stepId: 'metadata_extractor',
            service: 'metadata_extractor',
            label: 'Metadata Extraction',
            order: 0,
            enabled: true,
          },
        ],
      },
    }
    await db.batches.update({
      where: { id: batchId },
      data: { processing_details: JSON.stringify(details) },
    })
    const readinessSpy = vi
      .spyOn(pipelineTriggers, 'finalizePipelineReadinessIfDue')
      .mockRejectedValueOnce(new Error('Injected readiness failure'))
    const args = {
      body,
      parsed: {
        batchId,
        requestId: body.request_id,
        operationId: body.operation_id,
        queueItemId,
        stage: 'metadata_extractor',
        status: 'completed',
        errorMessage: '',
        idempotencyKey: 'idempotency-metadata-callback-1',
        executionMode: 'normal',
      },
    }

    try {
      await expect(applyMetadataCallbackCompletion(args)).rejects.toThrow('Injected readiness failure')
    } finally {
      readinessSpy.mockRestore()
    }

    const storedBatch = await db.batches.findUnique({ where: { id: batchId } })
    const storedDetails = JSON.parse(storedBatch?.processing_details ?? '{}') as {
      metadataExtractor: { status: string; completedAt?: string; callback?: { completedReceipts?: unknown } }
    }
    expect(storedDetails.metadataExtractor.status).toBe('running')
    expect(storedDetails.metadataExtractor.completedAt).toBeUndefined()
    expect(storedDetails.metadataExtractor.callback?.completedReceipts).toBeUndefined()
  })
})
