/**
 * Characters are organised using a path, such as `/Marvel/X-Men`. The root folder is `/`.
 * Names are kept as they were typed. Upper and lower case are treated as the same folder.
 */
export type Folder<T> = {
  /** Lower case path that always ends with a slash. Identifies the folder */
  key: string
  path: string
  name: string
  depth: number
  list: T[]
}

export type FolderTree<T> = Record<string, Folder<T>>

function toParts(path: string) {
  return path
    .split('/')
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .filter((part) => !!part)
}

export function toFolderPath(path = '') {
  return '/' + toParts(path).join('/')
}

export function toFolderKey(path = '') {
  const parts = toParts(path)
  return parts.length ? `/${parts.join('/').toLowerCase()}/` : '/'
}

/** @param visible Characters that don't match are not listed, but their folders still exist */
export function toFolderTree<T extends { folder?: string }>(
  items: T[],
  visible: (item: T) => boolean = () => true
): FolderTree<T> {
  const tree: FolderTree<T> = {
    '/': { key: '/', path: '/', name: 'No folder', depth: 0, list: [] },
  }

  for (const item of items) {
    let current = tree['/']
    for (const part of toParts(item.folder || '')) {
      const key = `${current.key}${part.toLowerCase()}/`
      tree[key] ??= {
        key,
        path: current.depth ? `${current.path}/${part}` : `/${part}`,
        name: part,
        depth: current.depth + 1,
        list: [],
      }
      current = tree[key]
    }
    if (visible(item)) current.list.push(item)
  }

  return tree
}

export function getChildFolders<T>(tree: FolderTree<T>, parent: Folder<T>) {
  return Object.values(tree)
    .filter((folder) => folder.depth === parent.depth + 1 && folder.key.startsWith(parent.key))
    .sort((l, r) => l.name.localeCompare(r.name))
}

/** Every folder, with children directly after their parent */
export function flattenFolders<T>(tree: FolderTree<T>, parent = tree['/']): Folder<T>[] {
  const children = getChildFolders(tree, parent)
  return [parent, ...children.flatMap((child) => flattenFolders(tree, child))]
}

/** Uses the existing spelling of folders that already exist */
export function matchFolderPath<T>(tree: FolderTree<T>, path: string) {
  let current = '/'
  const names = toParts(path).map((part) => {
    current += `${part.toLowerCase()}/`
    return tree[current]?.name ?? part
  })
  return '/' + names.join('/')
}

/** New locations, by folder, of everything within a folder and its sub-folders */
export function getFolderMoves<T extends { _id: string; folder?: string }>(
  items: T[],
  from: string,
  to: string
) {
  const key = toFolderKey(from)
  const depth = toParts(from).length
  const moves: Record<string, string[]> = {}
  if (!depth) return moves

  for (const item of items) {
    if (!toFolderKey(item.folder).startsWith(key)) continue
    const rest = toParts(item.folder || '').slice(depth)
    const target = toFolderPath([...toParts(to), ...rest].join('/'))
    moves[target] ??= []
    moves[target].push(item._id)
  }

  return moves
}
