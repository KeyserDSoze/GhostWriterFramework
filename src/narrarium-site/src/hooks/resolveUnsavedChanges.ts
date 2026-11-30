export async function resolveUnsavedChanges(options: {
  dirty: boolean;
  save: () => boolean | Promise<boolean>;
  saveMessage: string;
  discardMessage: string;
  onDiscard?: () => void;
}): Promise<boolean> {
  if (!options.dirty) return true;
  if (window.confirm(options.saveMessage)) return options.save();
  if (!window.confirm(options.discardMessage)) return false;
  options.onDiscard?.();
  return true;
}
