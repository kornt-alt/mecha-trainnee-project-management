// Validates checklist group writes while keeping the flat item list authoritative.
export function resolveChecklistGroups(groups, items, previousTask = {}) {
  if (groups !== undefined && !Array.isArray(groups)) return null;

  const ids = new Set();
  for (const group of groups || []) {
    if (typeof group?.id !== 'string' || !group.id.trim()
      || typeof group.title !== 'string' || !group.title.trim() || ids.has(group.id)) return null;
    ids.add(group.id);
  }

  const removedIds = new Set((previousTask.checklistGroups || [])
    .map((group) => group.id).filter((id) => !ids.has(id)));
  const itemsToUngroup = new Map((previousTask.checklist || [])
    .filter((item) => removedIds.has(item.groupId))
    .map((item) => [String(item.id), item.groupId]));

  // A group deletion cannot remove its items, even in a combined patch.
  const itemIds = new Set(items.map((item) => String(item?.id)));
  if ([...itemsToUngroup.keys()].some((id) => !itemIds.has(id))) return null;

  const checklist = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') return null;
    const removedGroup = itemsToUngroup.get(String(item.id));
    if (removedGroup !== undefined && item.groupId != null && item.groupId !== ''
      && item.groupId !== removedGroup) return null;
    if (item.groupId == null || item.groupId === '' || ids.has(item.groupId)) {
      checklist.push(item);
    } else if (removedGroup === item.groupId) {
      const { groupId, ...ungrouped } = item;
      checklist.push(ungrouped);
    } else {
      return null;
    }
  }

  return {
    checklist,
    ...(groups === undefined ? {} : {
      checklistGroups: groups.map(({ id, title }) => ({ id, title: title.trim() })),
    }),
  };
}
