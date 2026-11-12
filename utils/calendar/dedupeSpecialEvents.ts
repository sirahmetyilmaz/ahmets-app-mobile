/**
 * One entry per sourceId for '@TakvimScreen:specialEvents'. Older sync merges matched these
 * entries by content (they have no `id`, and `updatedAt` differs per device), so the list could
 * hold the same special day twice or more. A user-customised copy (usesBuiltInRule !== true)
 * beats a default one; otherwise the newest updatedAt wins. Entries without a sourceId are kept.
 * Same logic as the web's dedupeManagedSpecialEvents (ahmet-web/src/pages/TakvimPageModel.ts).
 */
export const dedupeManagedSpecialEvents = <T extends { sourceId?: unknown; updatedAt?: unknown; usesBuiltInRule?: unknown }>(events: T[]): T[] => {
  const indexBySourceId = new Map<string, number>();
  const result: T[] = [];
  const rank = (event: T) => [event.usesBuiltInRule === true ? 0 : 1, Number(event.updatedAt) || 0];
  events.forEach((event) => {
    const sourceId = event && typeof event.sourceId === 'string' ? event.sourceId : null;
    if (sourceId === null) {
      result.push(event);
      return;
    }
    const at = indexBySourceId.get(sourceId);
    if (at === undefined) {
      indexBySourceId.set(sourceId, result.length);
      result.push(event);
      return;
    }
    const [customNew, timeNew] = rank(event);
    const [customOld, timeOld] = rank(result[at]);
    if (customNew > customOld || (customNew === customOld && timeNew > timeOld)) result[at] = event;
  });
  return result;
};
