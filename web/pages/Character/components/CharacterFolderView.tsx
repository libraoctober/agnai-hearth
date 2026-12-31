import './characters.css'
import { Component, For, JSX, Show, createMemo, createSignal } from 'solid-js'
import { CardProps, ListCharacter, ViewProps } from './types'
import { AppSchema } from '/common/types'
import { Folder, FolderTree, getChildFolders, toFolderKey, toFolderTree } from '/common/folders'
import { MoveToFolder, RenameFolder } from './FolderModals'
import {
  useDragDropContext,
  createDraggable,
  createDroppable,
  DragOverlay,
} from '@thisbeyond/solid-dnd'

import Copy from 'lucide-solid/icons/copy'
import Download from 'lucide-solid/icons/download'
import Edit from 'lucide-solid/icons/square-pen'
import FolderInput from 'lucide-solid/icons/folder-input'
import GripHorizontal from 'lucide-solid/icons/grip-horizontal'
import MessageCircle from 'lucide-solid/icons/message-circle'
import MoreHorizontal from 'lucide-solid/icons/ellipsis'
import Star from 'lucide-solid/icons/star'
import Trash from 'lucide-solid/icons/trash'
import { CharacterAvatar } from '/web/shared/AvatarIcon'
import { A, useNavigate, useSearchParams } from '@solidjs/router'
import Button from '/web/shared/Button'
import { DropMenu } from '/web/shared/DropMenu'
import { HelpModal } from '/web/shared/Modal'
import { characterStore, quickCreateChat } from '/web/store'
import { ManualPaginate, usePagination } from '/web/shared/Paginate'
import Divider from '/web/shared/Divider'
import { isMobile, useResizeObserver } from '/web/shared/hooks'
import { Selectable } from '/web/shared/Selectable'

export const CharacterFolderView: Component<
  ViewProps & { characters: AppSchema.Character[]; favorites: AppSchema.Character[] }
> = (props) => {
  const chars = characterStore((s) => ({ list: s.characters.list, map: s.characters.map }))
  const [search, setSearch] = useSearchParams()
  const [, { onDragStart, onDragEnd }] = useDragDropContext()!
  const size = useResizeObserver()

  const [changeFolder, setChangeFolder] = createSignal<AppSchema.Character>()
  const [renaming, setRenaming] = createSignal<string>()
  const folder = createMemo(() => toFolderKey(search.folder))
  const mobile = isMobile()
  const [dragging, setDragging] = createSignal<ListCharacter>()
  const newDrop = createDroppable('new-folder')

  const selectFolder = (folder: string) => {
    setSearch({ folder })
    pager.setPage(1)
  }

  onDragStart(({ draggable }) => {
    setDragging(draggable.data as any)
  })

  onDragEnd(({ draggable, droppable }) => {
    const char = dragging()
    setDragging()

    if (!droppable) return
    if (droppable.id === 'new-folder') {
      setChangeFolder(char)
      return
    }

    if (!char) return
    if (toFolderKey(char.folder) === toFolderKey(droppable.id as string)) return
    characterStore.editMany([char._id], { type: 'folder', value: droppable.id as string })
  })

  const wrapStyle = createMemo(() => {
    if (mobile) return
    const rect = size.size()
    if (!rect.x || !rect.y) return
    const css: JSX.CSSProperties = {
      'max-height': `${document.body.clientHeight - rect.y - 48}px`,
    }

    return css
  })

  const folders = createMemo(() => {
    const visible = new Set(props.favorites.concat(props.characters).map((ch) => ch._id))
    return toFolderTree(chars.list, (ch) => visible.has(ch._id))
  })

  const inFolder = (ch: AppSchema.Character) => toFolderKey(ch.folder) === folder()
  const faveChars = createMemo(() => props.favorites.filter(inFolder))
  const folderChars = createMemo(() => props.characters.filter(inFolder))

  const pager = usePagination({
    name: 'character-list',
    items: folderChars,
    pageSize: 50,
  })

  return (
    <div class="flex h-full max-h-full w-full flex-col gap-2 rounded-md">
      <div class="my-1 flex w-full justify-center">
        <ManualPaginate size="sm" pager={pager} />
      </div>

      <div
        class="flex w-full flex-col gap-2 sm:flex-row"
        ref={(ref) => size.load(ref)}
        style={wrapStyle()}
      >
        <div
          class="flex max-h-[30vh] w-full shrink-0 flex-col gap-1 overflow-y-auto sm:max-h-none sm:w-[220px]"
          data-folder-list
        >
          <HelpModal title="Instructions" cta={<Button size="pill">Folders Guide</Button>}>
            <div class="flex flex-col gap-1">
              <div class="flex items-center gap-0.5">
                - Click <FolderInput size={16} /> to move a character, or drag it by its{' '}
                <GripHorizontal size={16} />
              </div>
              <div>
                - Use <b>Select</b> and <b>Move to folder</b> to move several at once
              </div>
              <div>
                - Open a folder and click <b>Edit folder</b> to rename or remove it
              </div>
              <div>- A folder disappears once nothing is left in it</div>
            </div>
          </HelpModal>
          <div
            ref={(ref) => newDrop(ref)}
            class="text-300 decoration-dotted"
            classList={{
              'text-900': !!dragging() && !newDrop.isActiveDroppable,
              'text-[var(--hl-500)]': newDrop.isActiveDroppable,
              underline: newDrop.isActiveDroppable,
            }}
          >
            + New Folder
          </div>
          <FolderContents
            folder={folders()['/']}
            tree={folders()}
            current={folder()}
            select={selectFolder}
          />
          <Show when={folder() !== '/' && folders()[folder()]}>
            <div class="mt-1">
              <Button size="pill" onClick={() => setRenaming(folders()[folder()].path)}>
                Edit folder
              </Button>
            </div>
          </Show>
        </div>

        <div class="flex w-full min-w-0 flex-col gap-1 sm:overflow-y-scroll" data-folder-chars>
          <For each={faveChars()}>
            {(char) => (
              <Selectable
                selecting={props.selecting}
                selected={props.selected[char._id] === true}
                onSelect={() => props.select(char._id)}
              >
                <Character
                  edit={() => props.setEdit(char)}
                  char={char}
                  toggleFavorite={(v) => props.toggleFavorite(char._id, v)}
                  delete={() => props.setDelete(char)}
                  download={() => props.setDownload(char)}
                  folder={() => setChangeFolder(char)}
                />
              </Selectable>
            )}
          </For>

          <Show when={faveChars().length && pager.items().length}>
            <Divider />
          </Show>

          <For each={pager.items()}>
            {(char) => (
              <Selectable
                selecting={props.selecting}
                selected={props.selected[char._id] === true}
                onSelect={() => props.select(char._id)}
              >
                <Character
                  edit={() => props.setEdit(char)}
                  char={char}
                  toggleFavorite={(v) => props.toggleFavorite(char._id, v)}
                  delete={() => props.setDelete(char)}
                  download={() => props.setDownload(char)}
                  folder={() => setChangeFolder(char)}
                />
              </Selectable>
            )}
          </For>
        </div>
      </div>

      <div class="mb-1 flex w-full justify-center">
        <ManualPaginate size="sm" pager={pager} />
      </div>

      <Show when={changeFolder()}>
        <MoveToFolder ids={[changeFolder()!._id]} close={() => setChangeFolder()} />
      </Show>
      <Show when={renaming()}>
        <RenameFolder
          folder={renaming()!}
          close={() => setRenaming()}
          onRenamed={(next) => selectFolder(next)}
        />
      </Show>

      <Show when={dragging()}>
        <DragOverlay>
          <div class="flex gap-2 rounded-md border-[1px] border-solid border-[var(--bg-500)] p-0.5">
            <CharacterAvatar
              format={{ size: 'sm', corners: 'circle' }}
              char={dragging()!}
              zoom={1.75}
            />
            {dragging()?.name}
          </div>
        </DragOverlay>
      </Show>
    </div>
  )
}

const FolderContents: Component<{
  folder: Folder<AppSchema.Character>
  tree: FolderTree<AppSchema.Character>
  current: string
  select: (folder: string) => void
}> = (props) => {
  const children = createMemo(() => getChildFolders(props.tree, props.folder))
  const drop = createDroppable(props.folder.path)
  const active = () => props.current === props.folder.key

  return (
    <div class="w-full">
      <button
        type="button"
        class="flex w-full items-center gap-1 rounded-md px-1 py-1 text-left decoration-dotted hover:bg-[var(--bg-700)]"
        classList={{
          'bg-[var(--bg-700)] text-[var(--hl-300)]': active(),
          'text-[var(--hl-500)] underline': drop.isActiveDroppable,
        }}
        onClick={() => props.select(props.folder.path)}
        ref={(ref) => drop(ref)}
      >
        <span class="ellipsis grow">{props.folder.name}</span>
        <span class="text-600 text-sm">{props.folder.list.length}</span>
      </button>

      <div style={{ 'margin-left': props.folder.depth ? '12px' : '0' }}>
        <For each={children()}>
          {(child) => (
            <FolderContents
              select={props.select}
              current={props.current}
              folder={child}
              tree={props.tree}
            />
          )}
        </For>
      </div>
    </div>
  )
}

const Character: Component<CardProps & { folder: () => void }> = (props) => {
  const drag = createDraggable(props.char._id, props.char)
  return (
    <div class="charlist select-none items-center rounded-md border-[1px] border-[var(--bg-800)] px-2 hover:border-[var(--bg-600)]">
      <div
        ref={(ref) => drag(ref)}
        class="charlist__grab cursor-grab"
        style={{ 'touch-action': 'none' }}
      >
        <GripHorizontal color="var(--bg-500)" />
      </div>

      <A
        class="charlist__content ellipsis flex w-full cursor-pointer items-center gap-2"
        href={`/character/${props.char._id}/chats`}
      >
        <CharacterAvatar format={{ size: 'sm', corners: 'circle' }} char={props.char} zoom={1.75} />
        <div class="flex w-full flex-col overflow-hidden">
          <div class="w-full overflow-hidden text-ellipsis whitespace-nowrap">
            {props.char.name}
          </div>
          <Show when={!!props.char.description}>
            <div class="text-600 ellipsis text-sm">{props.char.description}&nbsp;</div>
          </Show>
        </div>
      </A>

      <CharacterListOptions
        char={props.char}
        delete={props.delete}
        download={props.download}
        edit={props.edit}
        folder={props.folder}
        toggleFavorite={props.toggleFavorite}
      />
    </div>
  )
}

const CharacterListOptions: Component<{
  char: AppSchema.Character
  edit: () => void
  delete: () => void
  download: () => void
  folder: () => void
  toggleFavorite: (value: boolean) => void
}> = (props) => {
  let itemMenu!: HTMLDivElement
  const [listOpts, setListOpts] = createSignal(false)
  const nav = useNavigate()

  const size = 16

  return (
    <div class="charlist__options">
      <div class="mr-1 hidden flex-row items-center justify-center gap-2 sm:mr-0 sm:flex">
        <Show when={props.char.favorite}>
          <div class="icon-button" onClick={() => props.toggleFavorite(false)}>
            <Star size={size} class="fill-[var(--text-900)] text-[var(--text-900)]" />
          </div>
        </Show>
        <Show when={!props.char.favorite}>
          <div class="icon-button" onClick={() => props.toggleFavorite(true)}>
            <Star size={size} onClick={() => props.toggleFavorite(true)} />
          </div>
        </Show>

        <a onClick={props.folder} class="icon-button" role="button" aria-label="Move to folder">
          <FolderInput size={size} />
        </a>
        <a onClick={props.download} class="icon-button">
          <Download size={size} />
        </a>
        <a onClick={props.edit} class="icon-button">
          <Edit size={size} />
        </a>
        <a class="icon-button" onClick={() => nav(`/character/create/${props.char._id}`)}>
          <Copy size={size} class="icon-button" />
        </a>

        <a class="icon-button" onClick={props.delete}>
          <Trash size={size} onClick={props.delete} />
        </a>
      </div>
      <div class="flex items-center sm:hidden" onClick={() => setListOpts(true)} ref={itemMenu}>
        <MoreHorizontal size={size} class="icon-button" />
      </div>
      <DropMenu
        class="bg-[var(--bg-700)]"
        show={listOpts()}
        close={() => setListOpts(false)}
        parent={itemMenu}
        horz="left"
        vert="down"
      >
        <div class="flex flex-col gap-2 p-2 font-bold">
          <Button onClick={() => props.toggleFavorite(!props.char.favorite)} alignLeft size="sm">
            <Show when={props.char.favorite}>
              <Star size={size} class="text-900 fill-[var(--text-900)]" /> Unfavorite
            </Show>
            <Show when={!props.char.favorite}>
              <Star size={size} /> Favorite
            </Show>
          </Button>
          <Button onClick={() => quickCreateChat(props.char._id, nav)} alignLeft size="sm">
            <MessageCircle size={size} /> Chat
          </Button>
          <Button alignLeft onClick={props.folder} size="sm">
            <FolderInput size={size} /> Move to folder
          </Button>
          <Button alignLeft onClick={props.download} size="sm">
            <Download size={size} /> Download
          </Button>
          <Button alignLeft onClick={props.edit} size="sm">
            <Edit size={size} /> Edit
          </Button>
          <Button alignLeft onClick={() => nav(`/character/create/${props.char._id}`)} size="sm">
            <Copy size={size} /> Duplicate
          </Button>
          <Button alignLeft schema="red" onClick={props.delete} size="sm">
            <Trash size={size} /> Delete
          </Button>
        </div>
      </DropMenu>
    </div>
  )
}
