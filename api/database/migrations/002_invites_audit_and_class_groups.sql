-- =============================================================================
-- ScheduleApp — Migration 002: Auditoria de Convites + Turmas (Horário Padrão,
--                              Extraordinário, Intervalos e Matérias Vinculadas)
-- Segurança: Zero-Trust (RLS ativado + REVOKE ALL de PUBLIC, anon, authenticated;
--            100% das políticas controladas no backend C# via Secret Key).
-- =============================================================================

-- 1. Auditoria de uso dos links de convite (quem usou cada link e quando)
CREATE TABLE IF NOT EXISTS public.tenant_invite_usages (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    invite_id  UUID        NOT NULL REFERENCES public.tenant_invites(id) ON DELETE CASCADE,
    tenant_id  UUID        NOT NULL REFERENCES public.tenants(id)        ON DELETE CASCADE,
    user_id    UUID        NOT NULL REFERENCES public.users(id)          ON DELETE CASCADE,
    used_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_invite_usage_invite_user UNIQUE (invite_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_invite_usages_invite_id ON public.tenant_invite_usages (invite_id);
CREATE INDEX IF NOT EXISTS idx_invite_usages_tenant_id ON public.tenant_invite_usages (tenant_id);

-- 2. Turmas (Horário Padrão + Duração de 1 aula + Intervalos)
CREATE TABLE IF NOT EXISTS public.class_groups (
    id                      UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               UUID         NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name                    VARCHAR(120) NOT NULL,
    school_days             SMALLINT[]   NOT NULL DEFAULT '{1,2,3,4,5}', -- 1=Seg .. 6=Sab
    default_start_time      TIME         NOT NULL,
    default_end_time        TIME         NOT NULL,
    lesson_duration_minutes SMALLINT     NOT NULL CHECK (lesson_duration_minutes BETWEEN 15 AND 180),
    breaks_json             JSONB        NOT NULL DEFAULT '[]'::jsonb,   -- [{"label":"Recreio","startTime":"09:10","endTime":"09:30"}]
    is_active               BOOLEAN      NOT NULL DEFAULT true,
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_class_group_times CHECK (default_end_time > default_start_time)
);

CREATE INDEX IF NOT EXISTS idx_class_groups_tenant_active
    ON public.class_groups (tenant_id) WHERE is_active = true;

-- 3. Horários Extraordinários por dia da semana (dias que divergem do padrão da turma)
CREATE TABLE IF NOT EXISTS public.class_group_day_overrides (
    id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               UUID        NOT NULL REFERENCES public.tenants(id)      ON DELETE CASCADE,
    class_group_id          UUID        NOT NULL REFERENCES public.class_groups(id) ON DELETE CASCADE,
    day_of_week             SMALLINT    NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
    start_time              TIME        NOT NULL,
    end_time                TIME        NOT NULL,
    lesson_duration_minutes SMALLINT    CHECK (lesson_duration_minutes IS NULL OR lesson_duration_minutes BETWEEN 15 AND 180),
    breaks_json             JSONB,      -- se nulo, herda os intervalos padrão da turma
    CONSTRAINT uq_class_override_day UNIQUE (class_group_id, day_of_week),
    CONSTRAINT chk_class_override_times CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_class_overrides_group ON public.class_group_day_overrides (class_group_id);

-- 4. Matérias vinculadas à turma (com carga horária semanal)
CREATE TABLE IF NOT EXISTS public.class_group_subjects (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      UUID        NOT NULL REFERENCES public.tenants(id)      ON DELETE CASCADE,
    class_group_id UUID        NOT NULL REFERENCES public.class_groups(id) ON DELETE CASCADE,
    subject_id     UUID        NOT NULL REFERENCES public.subjects(id)     ON DELETE CASCADE,
    weekly_lessons SMALLINT    NOT NULL DEFAULT 1 CHECK (weekly_lessons BETWEEN 1 AND 30),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_class_group_subject UNIQUE (class_group_id, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_class_group_subjects_group   ON public.class_group_subjects (class_group_id);
CREATE INDEX IF NOT EXISTS idx_class_group_subjects_subject ON public.class_group_subjects (subject_id);

-- Hardening Zero-Trust (bloqueia acesso direto via Data API pública)
ALTER TABLE public.tenant_invite_usages      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_groups              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_group_day_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_group_subjects      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.tenant_invite_usages,
    public.class_groups,
    public.class_group_day_overrides,
    public.class_group_subjects
FROM PUBLIC, anon, authenticated;
