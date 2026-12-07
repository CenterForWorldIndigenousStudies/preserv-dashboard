// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_TITLE, GoogleDriveFolderTree } from '@molecules/GoogleDriveFolderTree'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let mountedRoot: Root | undefined

function renderTree(): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  mountedRoot = createRoot(container)

  act(() => {
    mountedRoot?.render(
      <GoogleDriveFolderTree
        rootFolders={[{ id: 'folder-1', name: 'Source Folder' }]}
        childFoldersByParent={{}}
        expandedFolderIds={{}}
        selectedFolderIds={{}}
        error={null}
        onToggleFolderSelection={() => {}}
        onToggleFolderExpansion={() => {}}
      />,
    )
  })

  return container
}

describe('GoogleDriveFolderTree', () => {
  afterEach(() => {
    act(() => {
      mountedRoot?.unmount()
    })
    mountedRoot = undefined
    document.body.replaceChildren()
  })

  it('renders the Google Drive section as an accordion expanded by default', () => {
    const container = renderTree()

    expect(container.querySelector('[aria-expanded="true"]')).not.toBeNull()
    expect(container.textContent).toContain(DEFAULT_TITLE)
    expect(container.textContent).toContain('Source Folder')
  })

  it('selects a file from a later page and keeps it selected when its folder closes', () => {
    const toggleFile = vi.fn()
    const loadMore = vi.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    mountedRoot = createRoot(container)
    const props = {
      rootFolders: [{ id: 'root', name: 'Root' }],
      childPagesByParent: {
        root: {
          items: [{ id: 'file-2', name: 'Second page.pdf', itemType: 'file' as const, parentId: 'root' }],
          nextPageToken: 'page-3',
        },
      },
      expandedFolderIds: { root: true },
      selectedFolderIds: {},
      selectedFileIds: {},
      error: null,
      onToggleFolderSelection: vi.fn(),
      onToggleFileSelection: toggleFile,
      onToggleFolderExpansion: vi.fn(),
      onLoadMore: loadMore,
    }
    act(() => mountedRoot?.render(<GoogleDriveFolderTree {...props} />))
    expect(container.textContent).toContain('Second page.pdf')
    void act(() =>
      container
        .querySelectorAll('input[type="checkbox"]')[1]
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    )
    expect(toggleFile).toHaveBeenCalledWith(props.childPagesByParent.root.items[0])
    act(() =>
      mountedRoot?.render(
        <GoogleDriveFolderTree
          {...props}
          expandedFolderIds={{}}
          selectedFileIds={{ 'file-2': props.childPagesByParent.root.items[0] }}
        />,
      ),
    )
    act(() =>
      mountedRoot?.render(
        <GoogleDriveFolderTree {...props} selectedFileIds={{ 'file-2': props.childPagesByParent.root.items[0] }} />,
      ),
    )
    expect((container.querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement).checked).toBe(true)
    act(() => {
      const more = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Load more'))
      more?.click()
    })
    expect(loadMore).toHaveBeenCalledWith('root', 'page-3')
  })

  it('shows files included by a selected ancestor folder', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    mountedRoot = createRoot(container)
    act(() =>
      mountedRoot?.render(
        <GoogleDriveFolderTree
          rootFolders={[{ id: 'root', name: 'Root' }]}
          childPagesByParent={{
            root: {
              items: [{ id: 'file', name: 'Included.pdf', itemType: 'file', parentId: 'root' }],
              nextPageToken: null,
            },
          }}
          expandedFolderIds={{ root: true }}
          selectedFolderIds={{ root: { id: 'root', name: 'Root' } }}
          selectedFileIds={{}}
          error={null}
          onToggleFolderSelection={() => {}}
          onToggleFileSelection={() => {}}
          onToggleFolderExpansion={() => {}}
          onLoadMore={() => {}}
        />,
      ),
    )
    expect(container.textContent).toContain('Included by selected folder')
    const checkboxes = container.querySelectorAll('input[type="checkbox"]')
    expect(checkboxes[1]?.hasAttribute('disabled')).toBe(true)
  })
})
