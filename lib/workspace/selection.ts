/** IDs بتاعت مصدر الواجهة بتبقى file:<material id> زي ما StudioPanels بيستخدمها. */
export function workspaceFileSourceId(materialId: string): string {
  return `file:${materialId}`;
}

/**
 * إرجاع المواد المحددة فعلًا. ممنوع نقارن file:<id> بـ id العادي:
 * المقارنة الغلط كانت بتخلي التحديد يروح وكل المصادر تتعالج.
 */
export function selectedWorkspaceMaterials<T extends { id: string }>(
  materials: T[],
  selectedSourceIds: ReadonlySet<string>,
): T[] {
  return materials.filter((material) =>
    selectedSourceIds.has(workspaceFileSourceId(material.id)),
  );
}
