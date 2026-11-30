import { z } from 'zod';

export const workingDraftSchema = z.object({
  note: z.string().default(''), area: z.string().default(''), typeId: z.string().default(''),
  inspectorId: z.string().default(''), contractorId: z.string().default(''),
  instruction: z.string().default(''), deadline: z.string().default(''),
  severity: z.number().int().min(1).max(3).default(2), publish: z.boolean().default(false),
  photo: z.object({ uri: z.string(), base64: z.string() }).optional(),
});
export type WorkingDraft = z.output<typeof workingDraftSchema>;
type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<unknown>;
  removeItem: (key: string) => Promise<unknown>;
};

export function createWorkingDraftStore(storage: Storage, key: string) {
  let pending = Promise.resolve();
  return {
    async load() {
      const raw = await storage.getItem(key);
      return raw ? workingDraftSchema.parse(JSON.parse(raw)) : undefined;
    },
    save(draft: WorkingDraft) {
      const stored = { ...draft, photo: draft.photo ? { uri: draft.photo.uri, base64: '' } : undefined };
      pending = pending.catch(() => {}).then(async () => {
        await storage.setItem(key, JSON.stringify(stored));
      });
      return pending;
    },
    flush: () => pending,
    async clear() {
      await pending.catch(() => {});
      await storage.removeItem(key);
    },
  };
}
