/** Lower case without accents, so "leviatan" finds "LEVIATÁN". */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

/** Items whose name contains the text. Names that start with it come first. */
export function searchByName<T extends { name: string }>(items: T[], query: string): T[] {
  const wanted = plain(query.trim())
  if (!wanted) return items
  const found = items.filter((item) => plain(item.name).includes(wanted))
  const starts = (item: T) => Number(plain(item.name).startsWith(wanted))
  return found.sort((a, b) => starts(b) - starts(a))
}
