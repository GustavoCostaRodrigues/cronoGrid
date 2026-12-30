import { apiRequest } from '@/shared/api/apiClient';
import type {
  AcceptInvitePayload,
  AuthResponse,
  ClassGroupDetail,
  ClassScheduleResponse,
  CreatedInviteResponse,
  InviteDetailsResponse,
  LinkedTeacher,
  LoginPayload,
  ManualScheduleEntryInput,
  PlatformDirectorInviteAudit,
  PlatformSchoolSummary,
  SaveClassGroupPayload,
  SchoolInviteSummary,
  SchoolMember,
  SessionProfileResponse,
  SubjectDetail,
  TeacherChangeRequest,
  TeacherCommitment,
  TeacherTimetableResponse,
} from '../types/auth.types';

export const authApi = {
  login(payload: LoginPayload): Promise<AuthResponse> {
    return apiRequest<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: payload,
    });
  },

  getCurrentProfile(token: string): Promise<SessionProfileResponse> {
    return apiRequest<SessionProfileResponse>('/api/v1/auth/me', {
      method: 'GET',
      token,
    });
  },

  switchTenant(token: string, tenantId: string): Promise<AuthResponse> {
    return apiRequest<AuthResponse>('/api/v1/auth/switch-tenant', {
      method: 'POST',
      token,
      body: { tenantId },
    });
  },

  // --- Onboarding por link de convite ---
  inspectInvite(inviteToken: string): Promise<InviteDetailsResponse> {
    return apiRequest<InviteDetailsResponse>(`/api/v1/invites/${encodeURIComponent(inviteToken)}`, {
      method: 'GET',
    });
  },

  acceptInvite(inviteToken: string, payload: AcceptInvitePayload): Promise<AuthResponse> {
    return apiRequest<AuthResponse>(`/api/v1/invites/${encodeURIComponent(inviteToken)}/accept`, {
      method: 'POST',
      body: payload,
    });
  },

  // --- Admin da Plataforma ---
  listSchools(token: string): Promise<PlatformSchoolSummary[]> {
    return apiRequest<PlatformSchoolSummary[]>('/api/v1/platform/schools', {
      method: 'GET',
      token,
    });
  },

  createSchool(token: string, name: string): Promise<PlatformSchoolSummary> {
    return apiRequest<PlatformSchoolSummary>('/api/v1/platform/schools', {
      method: 'POST',
      token,
      body: { name },
    });
  },

  updateSchoolStatus(
    token: string,
    schoolId: string,
    isActive: boolean,
    billingStatus: string,
  ): Promise<PlatformSchoolSummary> {
    return apiRequest<PlatformSchoolSummary>(`/api/v1/platform/schools/${schoolId}/status`, {
      method: 'PATCH',
      token,
      body: { isActive, billingStatus },
    });
  },

  createDirectorInvite(
    token: string,
    schoolId: string,
    targetEmail: string | null,
    expiresInDays = 7,
  ): Promise<CreatedInviteResponse> {
    return apiRequest<CreatedInviteResponse>(
      `/api/v1/platform/schools/${schoolId}/director-invites`,
      {
        method: 'POST',
        token,
        body: { targetEmail: targetEmail || null, expiresInDays },
      },
    );
  },

  listPlatformDirectorInvites(token: string): Promise<PlatformDirectorInviteAudit[]> {
    return apiRequest<PlatformDirectorInviteAudit[]>('/api/v1/platform/director-invites', {
      method: 'GET',
      token,
    });
  },

  revokePlatformDirectorInvite(token: string, inviteId: string): Promise<boolean> {
    return apiRequest<boolean>(`/api/v1/platform/director-invites/${inviteId}`, {
      method: 'DELETE',
      token,
    });
  },

  // --- Gestão da Escola (Diretor / Supervisor) ---
  listSchoolInvites(token: string): Promise<SchoolInviteSummary[]> {
    return apiRequest<SchoolInviteSummary[]>('/api/v1/school/invites', {
      method: 'GET',
      token,
    });
  },

  createSchoolInvite(
    token: string,
    payload: { targetRole: 'SUPERVISOR' | 'TEACHER'; targetEmail: string | null; maxUses: number; expiresInDays: number },
  ): Promise<CreatedInviteResponse> {
    return apiRequest<CreatedInviteResponse>('/api/v1/school/invites', {
      method: 'POST',
      token,
      body: payload,
    });
  },

  revokeSchoolInvite(token: string, inviteId: string): Promise<boolean> {
    return apiRequest<boolean>(`/api/v1/school/invites/${inviteId}`, {
      method: 'DELETE',
      token,
    });
  },

  listSchoolMembers(token: string): Promise<SchoolMember[]> {
    return apiRequest<SchoolMember[]>('/api/v1/school/members', {
      method: 'GET',
      token,
    });
  },

  updateMemberStatus(token: string, memberId: string, isActive: boolean): Promise<SchoolMember> {
    return apiRequest<SchoolMember>(`/api/v1/school/members/${memberId}/status`, {
      method: 'PATCH',
      token,
      body: { isActive },
    });
  },

  // --- Catálogo: Matérias e Professores ---
  listSubjects(token: string): Promise<SubjectDetail[]> {
    return apiRequest<SubjectDetail[]>('/api/v1/catalog/subjects', {
      method: 'GET',
      token,
    });
  },

  createSubject(token: string, name: string, code: string): Promise<SubjectDetail> {
    return apiRequest<SubjectDetail>('/api/v1/catalog/subjects', {
      method: 'POST',
      token,
      body: { name, code },
    });
  },

  deleteSubject(token: string, subjectId: string): Promise<boolean> {
    return apiRequest<boolean>(`/api/v1/catalog/subjects/${subjectId}`, {
      method: 'DELETE',
      token,
    });
  },

  updateSubjectTeachers(
    token: string,
    subjectId: string,
    teacherUserIds: string[],
  ): Promise<SubjectDetail> {
    return apiRequest<SubjectDetail>(`/api/v1/catalog/subjects/${subjectId}/teachers`, {
      method: 'PUT',
      token,
      body: { teacherUserIds },
    });
  },

  listActiveTeachers(token: string): Promise<LinkedTeacher[]> {
    return apiRequest<LinkedTeacher[]>('/api/v1/catalog/teachers', {
      method: 'GET',
      token,
    });
  },

  // --- Catálogo: Turmas ---
  listClassGroups(token: string): Promise<ClassGroupDetail[]> {
    return apiRequest<ClassGroupDetail[]>('/api/v1/catalog/class-groups', {
      method: 'GET',
      token,
    });
  },

  createClassGroup(token: string, payload: SaveClassGroupPayload): Promise<ClassGroupDetail> {
    return apiRequest<ClassGroupDetail>('/api/v1/catalog/class-groups', {
      method: 'POST',
      token,
      body: payload,
    });
  },

  updateClassGroup(
    token: string,
    classGroupId: string,
    payload: SaveClassGroupPayload,
  ): Promise<ClassGroupDetail> {
    return apiRequest<ClassGroupDetail>(`/api/v1/catalog/class-groups/${classGroupId}`, {
      method: 'PUT',
      token,
      body: payload,
    });
  },

  deleteClassGroup(token: string, classGroupId: string): Promise<boolean> {
    return apiRequest<boolean>(`/api/v1/catalog/class-groups/${classGroupId}`, {
      method: 'DELETE',
      token,
    });
  },

  // --- Grades Horárias (OR-Tools CP-SAT + Edição Manual) ---
  getClassSchedule(token: string, classGroupId: string): Promise<ClassScheduleResponse> {
    return apiRequest<ClassScheduleResponse>(
      `/api/v1/scheduling/class-groups/${classGroupId}/schedule`,
      {
        method: 'GET',
        token,
      },
    );
  },

  generateClassSchedule(
    token: string,
    classGroupId: string,
    replaceExisting: boolean,
  ): Promise<ClassScheduleResponse> {
    return apiRequest<ClassScheduleResponse>(
      `/api/v1/scheduling/class-groups/${classGroupId}/generate`,
      {
        method: 'POST',
        token,
        body: { replaceExisting },
      },
    );
  },

  saveManualSchedule(
    token: string,
    classGroupId: string,
    entries: ManualScheduleEntryInput[],
  ): Promise<ClassScheduleResponse> {
    return apiRequest<ClassScheduleResponse>(
      `/api/v1/scheduling/class-groups/${classGroupId}/entries`,
      {
        method: 'PUT',
        token,
        body: { entries },
      },
    );
  },

  // --- Agenda Consolidada do Professor ---
  getMyTimetable(token: string): Promise<TeacherTimetableResponse> {
    return apiRequest<TeacherTimetableResponse>('/api/v1/scheduling/my-timetable', {
      method: 'GET',
      token,
    });
  },

  // --- Impedimentos dos Professores e Solicitações de Alteração ---
  listCommitments(token: string): Promise<TeacherCommitment[]> {
    return apiRequest<TeacherCommitment[]>('/api/v1/scheduling/commitments', {
      method: 'GET',
      token,
    });
  },

  createCommitment(
    token: string,
    payload: { title: string; daysOfWeek: number[]; startTime: string; endTime: string },
  ): Promise<TeacherCommitment> {
    return apiRequest<TeacherCommitment>('/api/v1/scheduling/commitments', {
      method: 'POST',
      token,
      body: payload,
    });
  },

  requestCommitmentUpdate(
    token: string,
    commitmentId: string,
    payload: {
      title: string;
      daysOfWeek: number[];
      startTime: string;
      endTime: string;
      teacherNotes?: string | null;
    },
  ): Promise<TeacherChangeRequest> {
    return apiRequest<TeacherChangeRequest>(
      `/api/v1/scheduling/commitments/${commitmentId}/request-update`,
      {
        method: 'POST',
        token,
        body: payload,
      },
    );
  },

  requestCommitmentDelete(
    token: string,
    commitmentId: string,
    teacherNotes?: string | null,
  ): Promise<TeacherChangeRequest> {
    return apiRequest<TeacherChangeRequest>(
      `/api/v1/scheduling/commitments/${commitmentId}/request-delete`,
      {
        method: 'POST',
        token,
        body: { teacherNotes: teacherNotes || null },
      },
    );
  },

  requestSubjectsUpdate(
    token: string,
    subjectIds: string[],
    teacherNotes?: string | null,
  ): Promise<TeacherChangeRequest> {
    return apiRequest<TeacherChangeRequest>('/api/v1/scheduling/subjects/request-update', {
      method: 'POST',
      token,
      body: { subjectIds, teacherNotes: teacherNotes || null },
    });
  },

  listChangeRequests(token: string): Promise<TeacherChangeRequest[]> {
    return apiRequest<TeacherChangeRequest[]>('/api/v1/scheduling/change-requests', {
      method: 'GET',
      token,
    });
  },

  reviewChangeRequest(
    token: string,
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes?: string | null,
  ): Promise<TeacherChangeRequest> {
    return apiRequest<TeacherChangeRequest>(
      `/api/v1/scheduling/change-requests/${requestId}/review`,
      {
        method: 'POST',
        token,
        body: { decision, reviewNotes: reviewNotes || null },
      },
    );
  },
};
