import { Component, For, createMemo, createSignal } from 'solid-js'
import Button from '/web/shared/Button'
import { RootModal } from '/web/shared/Modal'
import TextInput from '/web/shared/TextInput'
import { characterStore, toastStore } from '/web/store'
import {
  flattenFolders,
  getFolderMoves,
  matchFolderPath,
  toFolderKey,
  toFolderPath,
  toFolderTree,
} from '/common/folders'

/** Only render while in use, so that it always starts using the current folder */
export const MoveToFolder: Component<{
  ids: string[]
  close: () => void
  onMoved?: () => void
}> = (props) => {
  const chars = characterStore((s) => ({ list: s.characters.list, map: s.characters.map }))
  const tree = createMemo(() => toFolderTree(chars.list))
  const [path, setPath] = createSignal(
    props.ids.length === 1 ? toFolderPath(chars.map[props.ids[0]]?.folder) : ''
  )
  const [saving, setSaving] = createSignal(false)

  const save = async () => {
    if (saving()) return
    setSaving(true)
    const folder = matchFolderPath(tree(), path())
    const count = props.ids.length

    await characterStore.editMany(props.ids, { type: 'folder', value: folder }, () => {
      toastStore.success(
        folder === '/'
          ? `Removed ${count} character(s) from their folder`
          : `Moved ${count} character(s) to ${folder.slice(1)}`
      )
      props.onMoved?.()
      props.close()
    })
    setSaving(false)
  }

  return (
    <RootModal
      title={
        props.ids.length === 1
          ? `Move ${chars.map[props.ids[0]]?.name}`
          : `Move ${props.ids.length} characters`
      }
      show
      close={props.close}
      footer={
        <>
          <Button schema="secondary" onClick={props.close}>
            Cancel
          </Button>
          <Button disabled={saving() || !path().trim()} onClick={save}>
            Move
          </Button>
        </>
      }
    >
      <div class="flex flex-col gap-2">
        <TextInput
          fieldName="folder-name"
          label="Folder"
          placeholder="E.g. Marvel or Marvel/X-Men"
          helperText="Choose a folder below, or type a new name. Use / for a folder within a folder."
          value={path()}
          onChange={(ev) => setPath(ev.currentTarget.value)}
        />
        <div class="flex max-h-[40vh] flex-col gap-1 overflow-y-auto" data-folder-options>
          <For each={flattenFolders(tree())}>
            {(folder) => (
              <button
                type="button"
                class="rounded-md px-2 py-1 text-left hover:bg-[var(--bg-600)]"
                classList={{
                  'bg-[var(--hl-800)]': !!path().trim() && toFolderKey(path()) === folder.key,
                  'bg-[var(--bg-700)]': !path().trim() || toFolderKey(path()) !== folder.key,
                }}
                style={{ 'margin-left': `${Math.max(folder.depth - 1, 0) * 16}px` }}
                onClick={() => setPath(folder.path)}
              >
                {folder.name}
              </button>
            )}
          </For>
        </div>
      </div>
    </RootModal>
  )
}

export const RenameFolder: Component<{
  folder: string
  close: () => void
  onRenamed: (folder: string) => void
}> = (props) => {
  const chars = characterStore((s) => ({ list: s.characters.list }))
  const [path, setPath] = createSignal(props.folder)
  const [saving, setSaving] = createSignal(false)

  const save = async (next: string) => {
    if (saving()) return
    setSaving(true)

    const moves = Object.entries(getFolderMoves(chars.list, props.folder, next))
    let moved = 0
    for (const [value, ids] of moves) {
      await characterStore.editMany(ids, { type: 'folder', value }, () => moved++)
    }

    setSaving(false)
    // The reason was already displayed. Keep the window open so that it can be tried again
    if (moved !== moves.length) return
    props.onRenamed(toFolderPath(next))
    props.close()
  }

  return (
    <RootModal
      title="Edit Folder"
      show
      close={props.close}
      footer={
        <>
          <Button schema="secondary" onClick={props.close}>
            Cancel
          </Button>
          <Button schema="warning" disabled={saving()} onClick={() => save('/')}>
            Remove Folder
          </Button>
          <Button disabled={saving() || toFolderPath(path()) === '/'} onClick={() => save(path())}>
            Rename
          </Button>
        </>
      }
    >
      <TextInput
        fieldName="rename-folder"
        label="Folder"
        helperText="Removing a folder keeps its characters. They move out of the folder instead."
        value={path()}
        onChange={(ev) => setPath(ev.currentTarget.value)}
      />
    </RootModal>
  )
}
