// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ProcessSelectedSourcesPanel } from '@molecules/ProcessSelectedSourcesPanel'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let mountedRoot: Root | undefined

describe('ProcessSelectedSourcesPanel', () => {
  afterEach(() => {
    act(() => mountedRoot?.unmount())
    mountedRoot = undefined
    document.body.replaceChildren()
  })

  it('uses an expandable section while preserving marked sources', () => {
    const folder = { id: 'folder-1', name: 'Interviews' }
    const container = document.createElement('div')
    document.body.appendChild(container)
    mountedRoot = createRoot(container)

    act(() =>
      mountedRoot?.render(
        <ProcessSelectedSourcesPanel folders={[folder]} files={[]} onRemoveFolder={() => {}} onRemoveFile={() => {}} />,
      ),
    )

    const summary = container.querySelector<HTMLElement>('[aria-expanded]')
    expect(summary?.getAttribute('aria-expanded')).toBe('true')
    act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click())
    act(() => summary?.click())
    expect(summary?.getAttribute('aria-expanded')).toBe('false')
    act(() => summary?.click())
    expect(container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true)
  })

  it('uses source checkboxes and removes checked folders and files with one button', () => {
    const onRemoveFolder = vi.fn()
    const onRemoveFile = vi.fn()
    const folder = { id: 'folder-1', name: 'Interviews' }
    const file = { id: 'file-1', name: 'Report.pdf', itemType: 'file' as const, parentId: 'folder-2' }
    const container = document.createElement('div')
    document.body.appendChild(container)
    mountedRoot = createRoot(container)

    act(() =>
      mountedRoot?.render(
        <ProcessSelectedSourcesPanel
          folders={[folder]}
          files={[file]}
          onRemoveFolder={onRemoveFolder}
          onRemoveFile={onRemoveFile}
        />,
      ),
    )

    const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    const removeButtons = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
      (button) => button.textContent?.trim() === 'Remove',
    )
    expect(checkboxes).toHaveLength(2)
    expect(removeButtons).toHaveLength(1)
    expect(removeButtons[0]?.disabled).toBe(true)
    expect(container.textContent).toContain('Folder · folder-1')
    expect(container.textContent).toContain('File · file-1')

    act(() => checkboxes[0]?.click())
    expect(removeButtons[0]?.disabled).toBe(false)
    expect(onRemoveFolder).not.toHaveBeenCalled()
    act(() => checkboxes[1]?.click())
    act(() => removeButtons[0]?.click())

    expect(onRemoveFolder).toHaveBeenCalledExactlyOnceWith(folder)
    expect(onRemoveFile).toHaveBeenCalledExactlyOnceWith(file)
    expect(removeButtons[0]?.disabled).toBe(true)
  })

  it('ignores a previously checked source after it disappears from the panel', () => {
    const onRemoveFolder = vi.fn()
    const onRemoveFile = vi.fn()
    const folder = { id: 'folder-1', name: 'Interviews' }
    const container = document.createElement('div')
    document.body.appendChild(container)
    mountedRoot = createRoot(container)
    const render = (folders: (typeof folder)[]) =>
      mountedRoot?.render(
        <ProcessSelectedSourcesPanel
          folders={folders}
          files={[]}
          onRemoveFolder={onRemoveFolder}
          onRemoveFile={onRemoveFile}
        />,
      )

    act(() => render([folder]))
    act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click())
    act(() => render([]))
    const removeButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Remove',
    )
    expect(removeButton?.disabled).toBe(true)
    act(() => removeButton?.click())
    expect(onRemoveFolder).not.toHaveBeenCalled()
  })
})
