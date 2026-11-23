import { useCallback } from 'react';
import { Link, Toast, ToastTitle, useToastController } from '@fluentui/react-components';
import type { AssignmentChange } from '@pab/shared';
import { useMetadataMutations } from '../api.ts';
import { TOASTER_ID } from '../util.ts';

/** Changes flow projects and offers Undo in a toast for 10 seconds. */
export function useAssign(tenantId: string) {
  const { assign } = useMetadataMutations(tenantId);
  const { dispatchToast, dismissToast } = useToastController(TOASTER_ID);
  return useCallback(
    async (changes: AssignmentChange[], message: string) => {
      if (changes.length === 0) return;
      try {
        const undo = await assign(changes);
        const toastId = `assign-${Date.now()}`;
        dispatchToast(
          <Toast>
            <ToastTitle action={<Link onClick={() => { dismissToast(toastId); void assign(undo); }}>Undo</Link>}>{message}</ToastTitle>
          </Toast>,
          { toastId, intent: 'success', timeout: 10_000 },
        );
      } catch (e) {
        dispatchToast(<Toast><ToastTitle>Couldn't change the project: {(e as Error).message}</ToastTitle></Toast>, { intent: 'error' });
      }
    },
    [assign, dispatchToast, dismissToast],
  );
}
