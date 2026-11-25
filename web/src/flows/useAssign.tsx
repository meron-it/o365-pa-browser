import { useCallback } from 'react';
import { Link, Toast, ToastTitle, useToastController } from '@fluentui/react-components';
import type { AssignmentChange, DeprecationChange } from '@pab/shared';
import { useMetadataMutations } from '../api.ts';
import { TOASTER_ID } from '../util.ts';

/**
 * Wraps a change that returns its own undo: runs it, then offers Undo in a toast for 10 seconds.
 * Failures show an error toast.
 */
function useUndoable<C>(apply: (changes: C[]) => Promise<C[]>, what: string) {
  const { dispatchToast, dismissToast } = useToastController(TOASTER_ID);
  return useCallback(
    async (changes: C[], message: string) => {
      if (changes.length === 0) return;
      try {
        const undo = await apply(changes);
        const toastId = `undo-${Date.now()}`;
        dispatchToast(
          <Toast>
            <ToastTitle action={<Link onClick={() => { dismissToast(toastId); void apply(undo); }}>Undo</Link>}>{message}</ToastTitle>
          </Toast>,
          { toastId, intent: 'success', timeout: 10_000 },
        );
      } catch (e) {
        dispatchToast(<Toast><ToastTitle>Couldn't change {what}: {(e as Error).message}</ToastTitle></Toast>, { intent: 'error' });
      }
    },
    [apply, what, dispatchToast, dismissToast],
  );
}

/** Changes flow projects, with Undo. */
export function useAssign(tenantId: string) {
  return useUndoable<AssignmentChange>(useMetadataMutations(tenantId).assign, 'the project');
}

/** Marks or unmarks flows as deprecated, with Undo. */
export function useDeprecate(tenantId: string) {
  return useUndoable<DeprecationChange>(useMetadataMutations(tenantId).setDeprecated, 'deprecation');
}
