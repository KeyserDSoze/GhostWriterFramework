import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Copy, CornerDownRight, CornerUpLeft, Lock, LockOpen, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import "@/i18n/scriptEditor";

/** An action of a block offered by the page around the editor (the Scripting area adds its AI actions here): it appears in the block's menu. */
export interface ScriptBlockAction {
  id: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  run(): void;
}

export interface ScriptBlockMenuProps {
  label: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  readOnly: boolean;
  locked: boolean;
  can: { up: boolean; down: boolean; indent: boolean; outdent: boolean };
  on: { up(): void; down(): void; indent(): void; outdent(): void; duplicate(): void; remove(): void; toggleLock(): void };
  /** The items of «Add after it» (the same as the block's «Add» menu). */
  addItems?: ReactNode;
  actions?: readonly ScriptBlockAction[];
}

/**
 * The actions of one block of a script. The same menu opens from its «⋯» button (a mouse, a finger, Enter or Space on the button), from a right
 * click on the block's header, and from the keyboard on the block (Shift+F10 or the context menu key); every action has its shortcut on the block.
 */
export function ScriptBlockMenu({ label, open, onOpenChange, readOnly, locked, can, on, addItems, actions = [] }: ScriptBlockMenuProps) {
  const { t } = useTranslation();
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10 sm:h-8 sm:w-8" aria-label={t("scriptEditor.block.menu", { label })}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem disabled={readOnly || !can.up} onSelect={on.up} aria-keyshortcuts="Alt+ArrowUp"><ArrowUp className="mr-2 h-4 w-4" />{t("scriptEditor.block.moveUp")}<DropdownMenuShortcut aria-hidden="true">Alt+↑</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem disabled={readOnly || !can.down} onSelect={on.down} aria-keyshortcuts="Alt+ArrowDown"><ArrowDown className="mr-2 h-4 w-4" />{t("scriptEditor.block.moveDown")}<DropdownMenuShortcut aria-hidden="true">Alt+↓</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem disabled={readOnly || !can.indent} onSelect={on.indent} aria-keyshortcuts="Alt+ArrowRight"><CornerDownRight className="mr-2 h-4 w-4" />{t("scriptEditor.block.indent")}<DropdownMenuShortcut aria-hidden="true">Alt+→</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem disabled={readOnly || !can.outdent} onSelect={on.outdent} aria-keyshortcuts="Alt+ArrowLeft"><CornerUpLeft className="mr-2 h-4 w-4" />{t("scriptEditor.block.outdent")}<DropdownMenuShortcut aria-hidden="true">Alt+←</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem disabled={readOnly} onSelect={on.duplicate} aria-keyshortcuts="Control+D"><Copy className="mr-2 h-4 w-4" />{t("scriptEditor.block.duplicate")}<DropdownMenuShortcut aria-hidden="true">Ctrl+D</DropdownMenuShortcut></DropdownMenuItem>
        {addItems && !readOnly && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger><Plus className="mr-2 h-4 w-4" />{t("scriptEditor.block.addAfter")}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-80 w-60 overflow-y-auto">{addItems}</DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuItem disabled={readOnly} onSelect={on.toggleLock}>
          {locked ? <LockOpen className="mr-2 h-4 w-4" /> : <Lock className="mr-2 h-4 w-4" />}
          {locked ? t("scriptEditor.block.unlock") : t("scriptEditor.block.lock")}
        </DropdownMenuItem>
        {actions.length > 0 && <DropdownMenuSeparator />}
        {actions.map((action) => (
          <DropdownMenuItem key={action.id} disabled={action.disabled} onSelect={() => action.run()}>
            {action.icon}
            {action.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={readOnly} onSelect={on.remove} aria-keyshortcuts="Delete" className="text-destructive focus:text-destructive">
          <Trash2 className="mr-2 h-4 w-4" />{t("scriptEditor.block.delete")}<DropdownMenuShortcut aria-hidden="true">Del</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
