import { api } from './client';

export interface CommunicationThread {
  id: string; vendorUserId: string | null; kind: 'message' | 'warning' | 'announcement'; subject: string;
  reason: string | null; correctiveActions: string | null; policyText: string | null; deadline: string | null;
  appealStatus: 'none' | 'pending' | 'accepted' | 'rejected'; createdAt: string; updatedAt: string;
}
export interface CommunicationDetail {
  thread: CommunicationThread;
  messages: CommunicationMessage[];
  evidence: CommunicationEvidence[];
}
export interface CommunicationMessage { id: string; authorRole: 'admin' | 'vendor'; kind: 'message' | 'appeal' | 'appeal_review'; body: string; createdAt: string }
export interface CommunicationEvidence { id: string; createdAt: string }
export interface CommunicationList { items: CommunicationThread[]; nextCursor: string | null }
export const getCommunications = (before?: string) => api<CommunicationList>(`/communication${before ? `?before=${encodeURIComponent(before)}` : ''}`);
export const getCommunication = (id: string) => api<CommunicationDetail>(`/communication/${encodeURIComponent(id)}`);
export const replyCommunication = (id: string, body: string, kind: 'message' | 'appeal') => api<{ ok: true }>(`/communication/${encodeURIComponent(id)}/messages`, { method: 'POST', body: { body, kind } });
export const askCommunicationAssistant = (id: string, task: 'explain' | 'troubleshoot') => api<{ reply: string }>(`/communication/${encodeURIComponent(id)}/assist`, { method: 'POST', body: { task } });
