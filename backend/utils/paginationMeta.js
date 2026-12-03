function paginationMeta({ page, pageSize, total }) {
  const safeTotal = Math.max(0, Number(total) || 0);
  return {
    page,
    page_size: pageSize,
    total: safeTotal,
    total_pages: Math.max(1, Math.ceil(safeTotal / pageSize))
  };
}

module.exports = { paginationMeta };
