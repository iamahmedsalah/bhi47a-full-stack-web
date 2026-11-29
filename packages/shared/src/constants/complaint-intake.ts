export interface ComplaintIntakeWindow {
  complaintsSystemOpen: boolean;
  complaintOpenAt?: string | Date | null;
  complaintCloseAt?: string | Date | null;
}

export function getComplaintIntakeStatus(window: ComplaintIntakeWindow, now = Date.now()) {
  if (!window.complaintsSystemOpen) return 'closed';
  if (window.complaintOpenAt && now < new Date(window.complaintOpenAt).getTime()) return 'scheduled';
  if (window.complaintCloseAt && now >= new Date(window.complaintCloseAt).getTime()) return 'expired';
  return 'open';
}

export type ComplaintIntakeStatus = ReturnType<typeof getComplaintIntakeStatus>;
