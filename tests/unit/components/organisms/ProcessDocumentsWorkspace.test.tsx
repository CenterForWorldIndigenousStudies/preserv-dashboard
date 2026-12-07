// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PROCESS_FOLDERS_PATH } from '@constants/paths'
import { ProcessSelectedSourcesPanel } from '@molecules/ProcessSelectedSourcesPanel'
import { ProcessDocumentsWorkspace } from '@organisms/ProcessDocumentsWorkspace'
import type { ReprocessingDraftDetail } from 'types/reprocessingDrafts'

const push = vi.fn()
const createBatchDraftAction = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push }),
}))

vi.mock('@lib/hooks/useBatchSearch', () => ({
  useBatchSearch: () => ({ exactMatch: null, error: null }),
}))

vi.mock('@organisms/ProcessBatchMonitor', () => ({
  ProcessBatchMonitor: () => <div />,
}))

vi.mock('@organisms/BatchDraftWorkspace', () => ({
  BatchDraftWorkspace: ({ selectedFiles }: { selectedFiles?: Record<string, { name: string }> }) => (
    <div>
      {'Draft workspace'}
      {Object.values(selectedFiles ?? {})
        .map((file) => file.name)
        .join(', ')}
      {Object.keys(selectedFiles ?? {}).length ? (
        <ProcessSelectedSourcesPanel
          folders={[]}
          files={
            Object.values(selectedFiles ?? {}) as {
              id: string
              name: string
              itemType: 'file'
              parentId: string | null
            }[]
          }
          onRemoveFolder={() => {}}
          onRemoveFile={() => {}}
        />
      ) : null}
    </div>
  ),
}))

vi.mock('@molecules/BatchCart', () => ({
  BatchCart: ({ onManageDraft }: { onManageDraft?: (draftId: string) => void }) => (
    <div>
      <button onClick={() => onManageDraft?.('draft-1')}>{'Manage draft-1'}</button>
    </div>
  ),
}))

vi.mock('@molecules/BatchDraftForm', () => ({
  BatchDraftForm: ({
    onNameChange,
    onSubmit,
    canSubmit,
  }: {
    onNameChange: (value: string) => void
    onSubmit: () => void
    canSubmit: boolean
  }) => (
    <div>
      <input aria-label={'Batch name'} onChange={(event) => onNameChange(event.target.value)} />
      <button type={'button'} disabled={!canSubmit} onClick={onSubmit}>
        {'Save batch draft'}
      </button>
    </div>
  ),
}))

vi.mock('@actions/batchDrafts', () => ({ createBatchDraftAction }))

vi.mock('@molecules/ConfirmationDialog', () => ({
  ConfirmationDialog: ({
    open,
    message,
    onConfirm,
    onCancel,
  }: {
    open: boolean
    message: string
    onConfirm: () => void
    onCancel: () => void
  }) =>
    open ? (
      <div>
        <div>{message}</div>
        <button onClick={onConfirm}>{'Discard and manage'}</button>
        <button onClick={onCancel}>{'Cancel'}</button>
      </div>
    ) : null,
}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let mountedRoot: Root | undefined

function renderWorkspace(
  props: {
    initialDraft?: ReprocessingDraftDetail
  } = {},
): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  mountedRoot = createRoot(container)

  act(() => {
    mountedRoot?.render(<ProcessDocumentsWorkspace initialBatches={[]} initialDrafts={[]} {...props} />)
  })

  return container
}

describe('ProcessDocumentsWorkspace', () => {
  afterEach(() => {
    act(() => {
      mountedRoot?.unmount()
    })
    mountedRoot = undefined
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it('presents the new batch draft workspace with Google Drive expanded', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === PROCESS_FOLDERS_PATH) {
        return Promise.resolve(
          new Response(JSON.stringify({ folders: [{ id: 'folder-1', name: 'Folder 1' }] }), { status: 200 }),
        )
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const container = renderWorkspace()
    await act(async () => {
      await Promise.resolve()
    })

    expect(container.textContent).toContain('Create a new batch')
    expect(container.textContent).toContain('Browse Google Drive files and folders')
    expect(container.querySelector('[aria-expanded="true"]')).not.toBeNull()
  })

  it('replaces the draft workspace with the new batch form', async () => {
    const container = renderWorkspace({ initialDraft: buildDraft() })
    await act(async () => {
      await Promise.resolve()
    })

    expect(container.textContent).toContain('Draft workspace')
    const createButton = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Create New Batch'),
    )
    expect(createButton).toBeDefined()

    act(() => {
      createButton?.click()
    })

    expect(container.textContent).not.toContain('Draft workspace')
    expect(container.querySelector('input[aria-label="Batch name"]')).not.toBeNull()
  })

  it('clears removal marks when opening a different draft with the same Drive file', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === PROCESS_FOLDERS_PATH) return Promise.resolve(new Response(JSON.stringify({ folders: [] })))
      if (url.includes('selectedId=file-1')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ items: [{ id: 'file-1', name: 'File.pdf', itemType: 'file', parentId: null }] }),
          ),
        )
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const firstDraft = { ...buildDraft(), sourceFileIds: ['file-1'] }
    const container = renderWorkspace({ initialDraft: firstDraft })
    await act(async () => {
      await Promise.resolve()
    })
    act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click())
    const removeButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Remove',
    )
    expect(removeButton?.disabled).toBe(false)

    act(() =>
      mountedRoot?.render(
        <ProcessDocumentsWorkspace
          initialBatches={[]}
          initialDrafts={[]}
          initialDraft={{ ...firstDraft, id: 'draft-2' }}
        />,
      ),
    )
    await act(async () => {
      await Promise.resolve()
    })
    const nextRemoveButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Remove',
    )
    expect(nextRemoveButton?.disabled).toBe(true)
  })

  it('confirms before managing a draft when the new batch form has changes', async () => {
    const container = renderWorkspace()
    await act(async () => {
      await Promise.resolve()
    })

    act(() => {
      const input = container.querySelector('input[aria-label="Batch name"]')
      if (!input) throw new Error('Batch name input not found')
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      valueSetter?.call(input, 'Unsaved batch')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    act(() => {
      const manageButton = [...container.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Manage draft-1'),
      )
      manageButton?.click()
    })

    expect(container.textContent).toContain('Your unsaved new batch changes will be lost.')
    expect(push).not.toHaveBeenCalled()

    act(() => {
      const cancelButton = [...container.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Cancel'),
      )
      cancelButton?.click()
    })

    expect(container.textContent).not.toContain('Your unsaved new batch changes will be lost.')
    expect(container.querySelector('input[aria-label="Batch name"]')).not.toBeNull()
    expect(push).not.toHaveBeenCalled()

    act(() => {
      const manageButton = [...container.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Manage draft-1'),
      )
      manageButton?.click()
    })

    act(() => {
      const confirmButton = [...container.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Discard and manage'),
      )
      confirmButton?.click()
    })

    expect(push).toHaveBeenCalledWith('/process-documents?draftId=draft-1')
  })

  it('creates a file-only batch draft with exact file IDs', async () => {
    createBatchDraftAction.mockResolvedValue({ ok: true, batchId: 'new-draft' })
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === PROCESS_FOLDERS_PATH)
        return Promise.resolve(new Response(JSON.stringify({ folders: [{ id: 'root', name: 'Root' }] })))
      if (url.includes('parentId=root'))
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{ id: 'file-1', name: 'File.pdf', itemType: 'file', parentId: 'root' }],
              nextPageToken: null,
            }),
          ),
        )
      throw new Error(`Unexpected request: ${url}`)
    })
    const container = renderWorkspace()
    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      const browse = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Browse')
      browse?.click()
      await Promise.resolve()
    })
    void act(() =>
      container
        .querySelectorAll('input[type="checkbox"]')[1]
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    )
    act(() => {
      const input = container.querySelector('input[aria-label="Batch name"]')
      if (!input) throw new Error('Batch name input not found')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'File batch')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;[...container.querySelectorAll('button')].find((button) => button.textContent === 'Save batch draft')?.click()
      await Promise.resolve()
    })
    expect(container.textContent).toContain('File.pdf')
    expect(createBatchDraftAction).toHaveBeenCalledWith(
      expect.objectContaining({ sourceFolderIds: [], sourceFileIds: ['file-1'], executionMode: 'normal' }),
    )
  })

  it('restores a saved file name when reopening a draft', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === PROCESS_FOLDERS_PATH) return Promise.resolve(new Response(JSON.stringify({ folders: [] })))
      if (url.includes('selectedId=file-1'))
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{ id: 'file-1', name: 'Saved.pdf', itemType: 'file', parentId: 'root' }],
            }),
          ),
        )
      throw new Error(`Unexpected request: ${url}`)
    })
    const container = renderWorkspace({ initialDraft: { ...buildDraft(), sourceFileIds: ['file-1'] } })
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.textContent).toContain('Saved.pdf')
  })
})

function buildDraft() {
  return {
    id: 'draft-1',
    name: 'Draft batch',
    collectionName: null,
    collectionNotes: null,
    restartStage: 'data_ingester' as const,
    requestedStages: ['data_ingester'] as const,
    reason: 'Initial preservation batch',
    documentCount: 0,
    createdAt: null,
    updatedAt: null,
    createdBy: null,
    updatedBy: null,
    documents: [],
  }
}
