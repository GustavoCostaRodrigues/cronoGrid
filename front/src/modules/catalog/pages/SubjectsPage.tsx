import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Plus, Trash2, UserCheck, Users, X } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button, InputField } from '@/shared/components/Primitives';
import {
  AccordionItem,
  AccordionSkeleton,
  PaginationBar,
  StatusBadge,
  useAccordionState,
} from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import type { LinkedTeacher, SubjectDetail } from '@/modules/identity/types/auth.types';

const PAGE_SIZE = 10;

function generateDefaultSubjectCode(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .slice(0, 3)
    .toUpperCase();
}

interface SubjectsPageProps {
  token: string;
}

export function SubjectsPage({ token }: SubjectsPageProps) {
  const [loading, setLoading] = useState(true);
  const [subjects, setSubjects] = useState<SubjectDetail[]>([]);
  const [allTeachers, setAllTeachers] = useState<LinkedTeacher[]>([]);
  const [page, setPage] = useState(1);
  const accordion = useAccordionState(false);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [isCodeEdited, setIsCodeEdited] = useState(false);

  const [editingSubject, setEditingSubject] = useState<SubjectDetail | null>(null);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [isSavingLinks, setIsSavingLinks] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [subList, teacherList] = await Promise.all([
        authApi.listSubjects(token),
        authApi.listActiveTeachers(token),
      ]);
      setSubjects(subList);
      setAllTeachers(teacherList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar matérias.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateSubject(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) {
      setError('Informe o nome da matéria.');
      return;
    }
    setIsCreating(true);
    try {
      await authApi.createSubject(token, name.trim(), code.trim());
      setName('');
      setCode('');
      setIsCodeEdited(false);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar matéria.');
    } finally {
      setIsCreating(false);
    }
  }

  async function handleDeleteSubject(subject: SubjectDetail) {
    setError(null);
    try {
      await authApi.deleteSubject(token, subject.id);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao remover matéria.');
    }
  }

  function openTeachersModal(subject: SubjectDetail) {
    setEditingSubject(subject);
    setSelectedTeacherIds(subject.teachers.map((t) => t.userId));
  }

  function toggleTeacher(userId: string) {
    setSelectedTeacherIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  }

  async function handleSaveTeachers() {
    if (!editingSubject) return;
    setError(null);
    setIsSavingLinks(true);
    try {
      await authApi.updateSubjectTeachers(token, editingSubject.id, selectedTeacherIds);
      setEditingSubject(null);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao atualizar professores vinculados.');
    } finally {
      setIsSavingLinks(false);
    }
  }

  const pagedSubjects = subjects.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page-stack">
      {error && <Alert variant="error">{error}</Alert>}

      <section className="page-card">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Cadastro</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Adicionar matéria
            </h2>
            <p className="page-card__sub">
              A sigla padrão utiliza as 3 primeiras letras sem acento e pode ser personalizada.
            </p>
          </div>
        </div>

        <form className="form-grid-4" onSubmit={handleCreateSubject} style={{ alignItems: 'end' }}>
          <div style={{ gridColumn: 'span 2' }}>
            <InputField
              id="subject-name"
              label="Nome da matéria"
              placeholder="Ex.: Física"
              value={name}
              onChange={(e) => {
                const next = e.target.value;
                setName(next);
                if (!isCodeEdited) setCode(generateDefaultSubjectCode(next));
              }}
            />
          </div>
          <InputField
            id="subject-code"
            label="Sigla"
            placeholder="FIS"
            className="mono"
            value={code}
            onChange={(e) => {
              const cleaned = e.target.value
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toUpperCase();
              setCode(cleaned);
              setIsCodeEdited(cleaned.trim().length > 0);
            }}
          />
          <Button type="submit" isLoading={isCreating}>
            <Plus size={15} />
            Adicionar matéria
          </Button>
        </form>
      </section>

      {/* Lista Accordion de Matérias */}
      <section className="page-card page-card--flush">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Catálogo disciplinar</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Matérias e professores vinculados
            </h2>
          </div>
          <span className="mono muted-text">{subjects.length} cadastrada(s)</span>
        </div>

        {loading ? (
          <AccordionSkeleton rows={5} />
        ) : subjects.length === 0 ? (
          <div className="empty-state">
            <BookOpen size={24} />
            <strong>Nenhuma matéria cadastrada</strong>
            <span>Cadastre as disciplinas acima para habilitar o convite de professores e turmas.</span>
          </div>
        ) : (
          <div className="swiss-reveal">
            <div className="swiss-accordion">
              {pagedSubjects.map((subject) => (
                <AccordionItem
                  key={subject.id}
                  id={subject.id}
                  isOpen={accordion.isOpen(subject.id)}
                  onToggle={accordion.toggle}
                  leading={<span className="code-badge">{subject.code}</span>}
                  title={subject.name}
                  subtitle={
                    subject.teachers.length === 0
                      ? 'Sem professores vinculados'
                      : subject.teachers.map((t) => t.fullName).join(', ')
                  }
                  trailing={
                    <StatusBadge variant={subject.teachers.length > 0 ? 'info' : 'neutral'}>
                      <span className="mono">{subject.teachers.length} prof.</span>
                    </StatusBadge>
                  }
                >
                  <div className="sub-panel">
                    <span className="eyebrow">
                      Professores vinculados ({subject.teachers.length})
                    </span>
                    {subject.teachers.length === 0 ? (
                      <span className="empty-val">Nenhum professor vinculado a esta disciplina</span>
                    ) : (
                      <div className="audit-list">
                        {subject.teachers.map((t) => (
                          <div key={t.userId} className="audit-item">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <UserCheck size={13} style={{ color: 'var(--primary-action)' }} />
                              <strong>{t.fullName}</strong>
                            </div>
                            <span className="muted-text">{t.email}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="swiss-accordion__footer">
                    <span className="muted-text">
                      Sigla: <strong className="mono">{subject.code}</strong>
                    </span>
                    <div className="inline-actions">
                      <Button
                        variant="secondary"
                        className="btn-sm"
                        onClick={() => openTeachersModal(subject)}
                      >
                        <Users size={13} />
                        Gerenciar professores
                      </Button>
                      <Button
                        variant="danger"
                        className="btn-sm"
                        onClick={() => void handleDeleteSubject(subject)}
                      >
                        <Trash2 size={13} />
                        Remover
                      </Button>
                    </div>
                  </div>
                </AccordionItem>
              ))}
            </div>

            <PaginationBar
              totalItems={subjects.length}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="matérias"
            />
          </div>
        )}
      </section>

      {/* Modal Swiss (3 zonas fixas com hairlines 1px) */}
      {editingSubject && (
        <div className="swiss-modal-backdrop" role="dialog" aria-modal="true">
          <div className="swiss-modal" style={{ maxWidth: 520 }}>
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Vínculo docente</span>
                <h2 className="swiss-modal__title">
                  {editingSubject.name} ({editingSubject.code})
                </h2>
                <p className="swiss-modal__subtitle">
                  Selecione os professores habilitados a lecionar esta disciplina.
                </p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setEditingSubject(null)}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              {allTeachers.length === 0 ? (
                <Alert variant="info">
                  Ainda não há professores ativos cadastrados nesta escola.
                </Alert>
              ) : (
                <div className="audit-list">
                  {allTeachers.map((teacher) => {
                    const checked = selectedTeacherIds.includes(teacher.userId);
                    return (
                      <label
                        key={teacher.userId}
                        className="audit-item"
                        style={{ cursor: 'pointer' }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTeacher(teacher.userId)}
                          />
                          <div>
                            <strong style={{ display: 'block', fontSize: 12.5 }}>
                              {teacher.fullName}
                            </strong>
                            <span className="muted-text">{teacher.email}</span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <span className="muted-text mono">
                {selectedTeacherIds.length} selecionado(s)
              </span>
              <div className="inline-actions">
                <Button variant="secondary" className="btn-sm" onClick={() => setEditingSubject(null)}>
                  Cancelar
                </Button>
                <Button className="btn-sm" isLoading={isSavingLinks} onClick={() => void handleSaveTeachers()}>
                  Salvar vínculos
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
