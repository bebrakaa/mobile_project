export async function deliverDraft(pending: boolean, findSaved: () => Promise<number | undefined>, send: () => Promise<number>) {
  if (pending) {
    const saved = await findSaved();
    if (saved !== undefined) return saved;
  }
  return send();
}
