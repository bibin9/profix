/* Round 8 design review: a report shows ONE solid (filled) headline tile, its main figure, and every other summary tile in
   the quiet outlined style. Before, Sales & Gross Margin filled two tiles and the gross-profit views three. Every figure
   stays; only which tile is filled changes. */

/** The id of the headline tile: the first of `prefer` that the report shows, otherwise the first tile. */
export function headlineId(ids: readonly string[], prefer: readonly string[] = []): string | undefined {
  return prefer.find(p => ids.includes(p)) ?? ids[0]
}

/** The same tiles with exactly one filled (`rich`): the headline. An empty list stays empty. */
export function oneHeadline<T extends { id: string; rich: boolean }>(tiles: readonly T[], prefer: readonly string[] = []): T[] {
  const lead = headlineId(tiles.map(t => t.id), prefer)
  return tiles.map(t => ({ ...t, rich: t.id === lead }))
}
