-- =============================================================================
-- ScheduleApp — Migration 004: Grades Horárias Geradas por Turma
-- Segurança: Zero-Trust (RLS ativado + REVOKE ALL de PUBLIC, anon, authenticated;
--            100% das políticas controladas no backend C# via Secret Key).
-- =============================================================================

-- 1. Cabeçalho da grade horária atual de cada turma
CREATE TABLE IF NOT EXISTS public.class_schedules (
    id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id            UUID        NOT NULL REFERENCES public.tenants(id)      ON DELETE CASCADE,
    class_group_id       UUID        NOT NULL REFERENCES public.class_groups(id) ON DELETE CASCADE,
    status               VARCHAR(24) NOT NULL DEFAULT 'DRAFT'
                                     CHECK (status IN ('DRAFT', 'PUBLISHED')),
    solver_status        VARCHAR(24) NOT NULL DEFAULT 'FEASIBLE',
    solve_time_ms        INTEGER     NOT NULL DEFAULT 0,
    generated_by_user_id UUID        NOT NULL REFERENCES public.users(id)        ON DELETE RESTRICT,
    generated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_class_schedules_group UNIQUE (class_group_id)
);

CREATE INDEX IF NOT EXISTS idx_class_schedules_tenant ON public.class_schedules (tenant_id);

-- 2. Alocações de aulas da grade (inclui horário real para detecção de choque entre turmas)
CREATE TABLE IF NOT EXISTS public.class_schedule_entries (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID        NOT NULL REFERENCES public.tenants(id)         ON DELETE CASCADE,
    schedule_id     UUID        NOT NULL REFERENCES public.class_schedules(id) ON DELETE CASCADE,
    class_group_id  UUID        NOT NULL REFERENCES public.class_groups(id)    ON DELETE CASCADE,
    subject_id      UUID        NOT NULL REFERENCES public.subjects(id)        ON DELETE RESTRICT,
    teacher_user_id UUID        NOT NULL REFERENCES public.users(id)           ON DELETE RESTRICT,
    day_of_week     SMALLINT    NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
    period_index    SMALLINT    NOT NULL CHECK (period_index >= 0),
    start_time      TIME        NOT NULL,
    end_time        TIME        NOT NULL,
    has_break_after BOOLEAN     NOT NULL DEFAULT false,
    CONSTRAINT uq_schedule_entry_slot UNIQUE (schedule_id, day_of_week, period_index),
    CONSTRAINT chk_schedule_entry_times CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_schedule_entries_schedule ON public.class_schedule_entries (schedule_id);
CREATE INDEX IF NOT EXISTS idx_schedule_entries_teacher_day
    ON public.class_schedule_entries (tenant_id, teacher_user_id, day_of_week);

-- Hardening Zero-Trust
ALTER TABLE public.class_schedules        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_schedule_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.class_schedules,
    public.class_schedule_entries
FROM PUBLIC, anon, authenticated;
