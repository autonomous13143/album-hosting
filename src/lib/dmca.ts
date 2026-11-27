/**
 * Centralized DMCA Status Classification & Normalization
 * Ensures reports strictly and predictably fall into one of:
 * - 'pending' (action required, new submission, received, under investigation, frozen)
 * - 'completed' (takedown executed, quarantined, confirmed removed, closed)
 * - 'rejected' (dismissed, fraudulent report, missing proof, perjury)
 */

export type DmcaCategory = 'pending' | 'completed' | 'rejected';

export const isCompletedDmcaStatus = (status: string | null | undefined): boolean => {
  if (!status) return false;
  const s = status.toLowerCase().trim();
  return (
    s === 'completed' ||
    s === 'resolved' ||
    s === 'takedown_complete' ||
    s === 'closed' ||
    s === 'deleted' ||
    s === 'restricted'
  );
};

export const isRejectedDmcaStatus = (status: string | null | undefined): boolean => {
  if (!status) return false;
  const s = status.toLowerCase().trim();
  return (
    s === 'rejected' ||
    s === 'dismissed' ||
    s === 'denied' ||
    s === 'cancelled' ||
    s === 'invalid' ||
    s === 'fraudulent'
  );
};

export const isPendingDmcaStatus = (status: string | null | undefined): boolean => {
  return !isCompletedDmcaStatus(status) && !isRejectedDmcaStatus(status);
};

export const getNormalizedDmcaStatus = (status: string | null | undefined): DmcaCategory => {
  if (isCompletedDmcaStatus(status)) return 'completed';
  if (isRejectedDmcaStatus(status)) return 'rejected';
  return 'pending';
};
