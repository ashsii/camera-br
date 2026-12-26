export const defaultFreeMisses = 1
export const freeMissLimit = (game) => game.settings?.freeMisses ?? defaultFreeMisses

export function roundPlan(game, round = game.round + 1) {
  const override = game.roundOverrides?.[round]
  return {
    count: override?.count ?? game.checkpointsPerRound ?? 1,
    seconds: override?.seconds ?? game.settings.seconds,
  }
}
