export async function readCompletePages(readPage, onProgress = () => {}, cancelled = () => false) {
  const docs = [], seen = new Set();
  let cursor = null;
  while (!cancelled()) {
    const page = await readPage(cursor);
    if (!Array.isArray(page.docs)) throw new Error('Invalid reporting page');
    for (const doc of page.docs) if (!seen.has(doc.id)) { seen.add(doc.id); docs.push(doc); }
    onProgress(docs.length);
    if (!page.nextCursor) return { docs, complete: true };
    if (page.nextCursor === cursor) throw new Error('Reporting pagination did not advance');
    cursor = page.nextCursor;
  }
  return null;
}
