function paginationMeta({ page, pageSize, total }) {
  const size = Number(pageSize);
  if (!Number.isSafeInteger(size) || size <= 0) throw new RangeError('Invalid page size');
  const count = Number(total);
  const safeTotal = Number.isFinite(count) ? Math.max(0, count) : 0;
  return {
    page,
    page_size: size,
    total: safeTotal,
    total_pages: Math.max(1, Math.ceil(safeTotal / size))
  };
}

module.exports = { paginationMeta };
