-- =============================================================================
-- ScheduleApp — Migration 001: Identity (Supabase Auth + Multi-Tenant + Invites)
--                              & Catalog Base
-- Alvo: Supabase (PostgreSQL 15+)
-- Segurança:
--   - Senhas gerenciadas exclusivamente pelo Supabase Auth (auth.users).
--   - Nenhuma coluna de senha/hash existe no schema public.
--   - Zero-Trust: RLS ativado + REVOKE ALL para PUBLIC, anon e authenticated.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Escolas (Tenants)
CREATE TABLE IF NOT EXISTS public.tenants (
    id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    name           VARCHAR(160) NOT NULL,
    slug           VARCHAR(120) NOT NULL,
    is_active      BOOLEAN      NOT NULL DEFAULT true,
    billing_status VARCHAR(32)  NOT NULL DEFAULT 'Active'
                                CHECK (billing_status IN ('Active', 'PastDue', 'Suspended')),
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uq_tenants_slug UNIQUE (slug)
);

-- 2. Perfis de Usuários (vinculados 1:1 ao auth.users do Supabase Auth — SEM e-mail nem senha)
CREATE TABLE IF NOT EXISTS public.users (
    id                UUID         PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name         VARCHAR(160) NOT NULL,
    is_platform_admin BOOLEAN      NOT NULL DEFAULT false,
    is_active         BOOLEAN      NOT NULL DEFAULT true,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- 3. Vínculo Usuário <-> Escola (suporta professor em múltiplas escolas)
CREATE TABLE IF NOT EXISTS public.tenant_members (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL REFERENCES public.users(id)   ON DELETE CASCADE,
    role       VARCHAR(32) NOT NULL CHECK (role IN ('Director', 'Supervisor', 'Teacher')),
    is_active  BOOLEAN     NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_tenant_members_tenant_user UNIQUE (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_members_user_id   ON public.tenant_members (user_id);
CREATE INDEX IF NOT EXISTS idx_tenant_members_tenant_id ON public.tenant_members (tenant_id);

-- 4. Links de Convite (armazena apenas SHA-256 do token)
CREATE TABLE IF NOT EXISTS public.tenant_invites (
    id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          UUID         NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    target_role        VARCHAR(32)  NOT NULL CHECK (target_role IN ('Director', 'Supervisor', 'Teacher')),
    target_email       VARCHAR(256),
    token_hash         VARCHAR(128) NOT NULL,
    max_uses           INTEGER      NOT NULL DEFAULT 1 CHECK (max_uses > 0),
    uses_count         INTEGER      NOT NULL DEFAULT 0 CHECK (uses_count >= 0 AND uses_count <= max_uses),
    expires_at         TIMESTAMPTZ  NOT NULL,
    revoked_at         TIMESTAMPTZ,
    created_by_user_id UUID         NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uq_tenant_invites_token_hash UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_tenant_invites_tenant_role ON public.tenant_invites (tenant_id, target_role);
CREATE INDEX IF NOT EXISTS idx_tenant_invites_created_by  ON public.tenant_invites (created_by_user_id);

-- 5. Matérias por Escola (Módulo Catalog)
CREATE TABLE IF NOT EXISTS public.subjects (
    id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID         NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name       VARCHAR(120) NOT NULL,
    code       VARCHAR(24)  NOT NULL,
    is_active  BOOLEAN      NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uq_subjects_tenant_code UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_subjects_tenant_active ON public.subjects (tenant_id) WHERE is_active = true;

-- 6. Vínculo N:N Professor <-> Matérias (uma matéria pode ter vários professores)
CREATE TABLE IF NOT EXISTS public.teacher_subjects (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID        NOT NULL REFERENCES public.tenants(id)  ON DELETE CASCADE,
    teacher_user_id UUID        NOT NULL REFERENCES public.users(id)    ON DELETE CASCADE,
    subject_id      UUID        NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_teacher_subjects_unique UNIQUE (tenant_id, teacher_user_id, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_teacher_subjects_teacher ON public.teacher_subjects (tenant_id, teacher_user_id);
CREATE INDEX IF NOT EXISTS idx_teacher_subjects_subject ON public.teacher_subjects (subject_id);

-- =============================================================================
-- HARDENING ZERO-TRUST (Supabase Data API / PostgREST)
-- Bloqueia 100% do acesso direto pelas chaves publishable/anon/authenticated.
-- =============================================================================

ALTER TABLE public.tenants          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_members   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_invites   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_subjects ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.tenants,
    public.users,
    public.tenant_members,
    public.tenant_invites,
    public.subjects,
    public.teacher_subjects
FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- OPCIONAL: Se você criar sua conta de Admin manualmente em
-- Supabase Dashboard -> Authentication -> Users -> Add user,
-- rode o comando abaixo substituindo pelo seu e-mail e nome:
--
-- INSERT INTO public.users (id, full_name, is_platform_admin, is_active)
-- SELECT id, 'Seu Nome', true, true
-- FROM auth.users
-- WHERE lower(email) = lower('seu-email-adm@dominio.com')
-- ON CONFLICT (id) DO UPDATE SET is_platform_admin = true, is_active = true;
-- =============================================================================
