import type { LayerMove } from "@/types/sync";

/** Un anchor rimosso nel frattempo non cambia l'ordine degli altri elementi. */
export function moveLayer(order: string[], move: LayerMove): string[] {
  const from = order.indexOf(move.id);
  if (from === -1) return order;
  let to: number;
  if (move.position === "front") to = order.length - 1;
  else if (move.position === "back") to = 0;
  else if ("anchorId" in move) {
    const anchor = order.indexOf(move.anchorId);
    if (anchor === -1 || anchor === from) return order;
    to = anchor - (anchor > from ? 1 : 0) + (move.position === "after" ? 1 : 0);
  } else return order;
  if (to === from) return order;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, move.id);
  return next;
}
