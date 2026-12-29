-- =============================================================================
-- ScheduleApp — Migration 003: Compromissos dos Professores e Solicitações de
--                              Alteração (Aprovação/Reprovação Justificada)
-- Segurança: Zero-Trust (RLS ativado + REVOKE ALL de PUBLIC, anon, authenticated;
--            100% das políticas controladas no backend C# via Secret Key).
-- =============================================================================

-- 1. Compromissos dos professores (título, dias da semana e horário real de relógio)
CREATE TABLE IF NOT EXISTS public.teacher_commitments (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID         NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    teacher_user_id UUID         NOT NULL REFERENCES public.users(id)   ON DELETE CASCADE,
    title           VARCHAR(160) NOT NULL,
    days_of_week    SMALLINT[]   NOT NULL, -- 1=Seg .. 6=Sab
    start_time      TIME         NOT NULL,
    end_time        TIME         NOT NULL,
    is_active       BOOLEAN      NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_commitment_times CHECK (end_time > start_time),
    CONSTRAINT chk_commitment_days  CHECK (cardinality(days_of_week) > 0)
);

CREATE INDEX IF NOT EXISTS idx_teacher_commitments_teacher
    ON public.teacher_commitments (tenant_id, teacher_user_id)
    WHERE is_active = true;

-- 2. Solicitações de alteração de matérias ou compromissos (pendente -> aprovada/reprovada)
CREATE TABLE IF NOT EXISTS public.teacher_change_requests (
    id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id            UUID        NOT NULL REFERENCES public.tenants(id)             ON DELETE CASCADE,
    teacher_user_id      UUID        NOT NULL REFERENCES public.users(id)               ON DELETE CASCADE,
    request_type         VARCHAR(32) NOT NULL CHECK (request_type IN ('SUBJECTS_UPDATE', 'COMMITMENT_UPDATE', 'COMMITMENT_DELETE')),
    target_commitment_id UUID        REFERENCES public.teacher_commitments(id)          ON DELETE SET NULL,
    current_data_json    JSONB       NOT NULL DEFAULT '{}'::jsonb,
    proposed_data_json   JSONB       NOT NULL DEFAULT '{}'::jsonb,
    teacher_notes        TEXT,
    status               VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewed_by_user_id  UUID        REFERENCES public.users(id)                        ON DELETE SET NULL,
    review_notes         TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at          TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_change_requests_tenant_status
    ON public.teacher_change_requests (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_change_requests_teacher
    ON public.teacher_change_requests (tenant_id, teacher_user_id, created_at DESC);

-- Hardening Zero-Trust
ALTER TABLE public.teacher_commitments     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_change_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.teacher_commitments,
    public.teacher_change_requests
FROM PUBLIC, anon, authenticated;
