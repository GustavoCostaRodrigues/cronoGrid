export type AppRole = 'PLATFORM_ADMIN' | 'DIRECTOR' | 'SUPERVISOR' | 'TEACHER';

export interface SubjectSummary {
  id: string;
  name: string;
  code: string;
}

export interface LinkedTeacher {
  userId: string;
  fullName: string;
  email: string;
}

export interface SubjectDetail extends SubjectSummary {
  teachers: LinkedTeacher[];
}

export interface BreakWindow {
  label: string;
  startTime: string;
  endTime: string;
}

export interface ClassGroupDayOverride {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  lessonDurationMinutes: number | null;
  breaks: BreakWindow[] | null;
}

export interface ClassGroupSubjectInput {
  subjectId: string;
  weeklyLessons: number;
}

export interface ClassGroupSubjectDetail {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  weeklyLessons: number;
}

export interface SaveClassGroupPayload {
  name: string;
  schoolDays: number[];
  defaultStartTime: string;
  defaultEndTime: string;
  lessonDurationMinutes: number;
  breaks: BreakWindow[];
  dayOverrides: ClassGroupDayOverride[];
  subjects: ClassGroupSubjectInput[];
}

export interface ClassGroupDetail {
  id: string;
  name: string;
  schoolDays: number[];
  defaultStartTime: string;
  defaultEndTime: string;
  lessonDurationMinutes: number;
  breaks: BreakWindow[];
  dayOverrides: ClassGroupDayOverride[];
  subjects: ClassGroupSubjectDetail[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthenticatedUser {
  id: string;
  fullName: string;
  email: string;
  role: AppRole | string;
  isPlatformAdmin: boolean;
}

export interface AuthenticatedTenant {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface AuthResponse {
  accessToken: string;
  expiresAt: string;
  user: AuthenticatedUser;
  tenant: AuthenticatedTenant | null;
  availableTenants: AuthenticatedTenant[];
}

export interface SessionProfileResponse {
  user: AuthenticatedUser;
  tenant: AuthenticatedTenant | null;
  availableTenants: AuthenticatedTenant[];
  teacherSubjects: SubjectSummary[];
}

export interface LoginPayload {
  email: string;
  password: string;
  rememberMe: boolean;
}

export interface InviteDetailsResponse {
  schoolName: string;
  targetRole: 'DIRECTOR' | 'SUPERVISOR' | 'TEACHER' | string;
  targetEmail: string | null;
  expiresAt: string;
  availableSubjects: SubjectSummary[];
}

export interface AcceptInvitePayload {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptedTerms: boolean;
  subjectIds?: string[];
}

export interface PlatformSchoolSummary {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  billingStatus: 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatedInviteResponse {
  inviteId: string;
  tenantId: string;
  schoolName: string;
  targetRole: string;
  targetEmail: string | null;
  maxUses: number;
  expiresAt: string;
  token: string;
  invitePath: string;
}

export interface InviteCreator {
  userId: string;
  fullName: string;
  email: string;
}

export interface InviteUsage {
  userId: string;
  fullName: string;
  email: string;
  usedAt: string;
}

export interface SchoolInviteSummary {
  id: string;
  targetRole: string;
  targetEmail: string | null;
  maxUses: number;
  usesCount: number;
  expiresAt: string;
  revokedAt: string | null;
  isUsable: boolean;
  createdAt: string;
  createdBy: InviteCreator;
  usages: InviteUsage[];
}

export interface PlatformDirectorInviteAudit {
  id: string;
  tenantId: string;
  schoolName: string;
  targetEmail: string | null;
  maxUses: number;
  usesCount: number;
  expiresAt: string;
  revokedAt: string | null;
  isUsable: boolean;
  createdAt: string;
  createdBy: InviteCreator;
  usages: InviteUsage[];
}

export interface SchoolMember {
  memberId: string;
  userId: string;
  fullName: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
}

export interface ClassBreakInfo {
  label: string;
  startTime: string;
  endTime: string;
}

export interface ClassDayScheduleInfo {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  lessonDurationMinutes: number;
  isExtraordinary: boolean;
  breaks: ClassBreakInfo[];
}

export interface ClassScheduleSlot {
  dayOfWeek: number;
  periodIndex: number;
  startTime: string;
  endTime: string;
  hasBreakAfter: boolean;
  isExtraordinary?: boolean;
  breakAfterLabel?: string | null;
  breakAfterStartTime?: string | null;
  breakAfterEndTime?: string | null;
}

export interface CandidateTeacherInfo {
  teacherUserId: string;
  fullName: string;
}

export interface ClassSubjectSchedulingInfo {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  weeklyLessons: number;
  candidateTeachers: CandidateTeacherInfo[];
}

export interface TeacherSlotBlock {
  teacherUserId: string;
  dayOfWeek: number;
  periodIndex: number;
  kind: 'COMMITMENT' | 'OTHER_CLASS' | string;
  reason: string;
}

export interface ScheduleEntry {
  dayOfWeek: number;
  periodIndex: number;
  startTime: string;
  endTime: string;
  hasBreakAfter: boolean;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  teacherUserId: string;
  teacherName: string;
}

export interface ClassScheduleMetadata {
  id: string;
  status: string;
  solverStatus: string;
  solveTimeMs: number;
  generatedByName: string;
  generatedAt: string;
  updatedAt: string;
}

export interface ClassScheduleResponse {
  classGroupId: string;
  classGroupName: string;
  defaultStartTime?: string;
  defaultEndTime?: string;
  defaultLessonDurationMinutes?: number;
  schoolDays: number[];
  daySchedules?: ClassDayScheduleInfo[];
  slots: ClassScheduleSlot[];
  subjects: ClassSubjectSchedulingInfo[];
  blockedTeacherSlots: TeacherSlotBlock[];
  hasSchedule: boolean;
  schedule: ClassScheduleMetadata | null;
  entries: ScheduleEntry[];
}

export interface ManualScheduleEntryInput {
  dayOfWeek: number;
  periodIndex: number;
  subjectId: string;
  teacherUserId: string;
}

export interface TeacherCommitment {
  id: string;
  teacherUserId: string;
  teacherName: string;
  title: string;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  hasPendingRequest: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChangeRequestCommitmentSnapshot {
  title?: string;
  daysOfWeek?: number[];
  startTime?: string;
  endTime?: string;
}

export interface ChangeRequestSubjectsSnapshot {
  subjects?: Array<{ id: string; name: string; code: string }>;
}

export interface TeacherChangeRequest {
  id: string;
  teacherUserId: string;
  teacherName: string;
  requestType: 'SUBJECTS_UPDATE' | 'COMMITMENT_UPDATE' | 'COMMITMENT_DELETE' | string;
  targetCommitmentId: string | null;
  currentData: ChangeRequestCommitmentSnapshot & ChangeRequestSubjectsSnapshot;
  proposedData: ChangeRequestCommitmentSnapshot & ChangeRequestSubjectsSnapshot;
  teacherNotes: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | string;
  reviewedByName: string | null;
  reviewNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface TeacherTimetableLesson {
  classGroupId: string;
  classGroupName: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  dayOfWeek: number;
  periodIndex: number;
  startTime: string;
  endTime: string;
}

export interface TeacherTimetableResponse {
  lessons: TeacherTimetableLesson[];
}
