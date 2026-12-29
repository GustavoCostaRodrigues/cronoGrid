import { useState } from 'react';
import { BookOpen, Edit3, X } from 'lucide-react';
import { ApiClientError } from '@/shared/api/apiClient';
import { Alert, Button, InputField } from '@/shared/components/Primitives';
import { AccordionItem, StatusBadge, useAccordionState } from '@/shared/components/SwissPrimitives';
import { authApi } from '@/modules/identity/services/authApi';
import type { SubjectDetail, SubjectSummary } from '@/modules/identity/types/auth.types';

interface TeacherSubjectsPageProps {
  token: string;
  subjects: SubjectSummary[];
}

export function TeacherSubjectsPage({ token, subjects }: TeacherSubjectsPageProps) {
  const accordion = useAccordionState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [allSubjects, setAllSubjects] = useState<SubjectDetail[]>([]);
  const [loadingSubjects, setLoadingSubjects] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function openRequestModal() {
    setError(null);
    setSuccess(null);
    setSelectedIds(subjects.map((s) => s.id));
    setNotes('');
    setModalOpen(true);

    if (allSubjects.length === 0) {
      setLoadingSubjects(true);
      try {
        const list = await authApi.listSubjects(token);
        setAllSubjects(list);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar disciplinas da escola.');
      } finally {
        setLoadingSubjects(false);
      }
    }
  }

  function toggleSubject(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleSubmitRequest(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setError('Selecione ao menos uma disciplina.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await authApi.requestSubjectsUpdate(token, selectedIds, notes.trim() || null);
      setModalOpen(false);
      setSuccess(
        'Solicitação de alteração de matérias enviada para aprovação da direção/supervisão. Acompanhe o status em Meus Impedimentos > Solicitações.',
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao enviar solicitação.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page-stack swiss-reveal">
      {success && <Alert variant="success">{success}</Alert>}
      {error && !modalOpen && <Alert variant="error">{error}</Alert>}

      <section className="page-card page-card--flush">
        <div className="page-card__head">
          <div>
            <span className="eyebrow">Atribuição docente</span>
            <h2 className="page-card__title" style={{ marginTop: 2 }}>
              Minhas matérias vinculadas
            </h2>
          </div>

          <div className="inline-actions">
            <span className="mono muted-text">{subjects.length} disciplina(s)</span>
            <Button
              type="button"
              variant="secondary"
              className="btn-sm"
              onClick={() => void openRequestModal()}
            >
              <Edit3 size={13} />
              Solicitar alteração
            </Button>
          </div>
        </div>

        {subjects.length === 0 ? (
          <div className="empty-state">
            <BookOpen size={24} />
            <strong>Nenhuma matéria vinculada</strong>
            <span>Solicite o vínculo das suas disciplinas para aprovação da coordenação.</span>
          </div>
        ) : (
          <div className="swiss-accordion">
            {subjects.map((sub) => (
              <AccordionItem
                key={sub.id}
                id={sub.id}
                isOpen={accordion.isOpen(sub.id)}
                onToggle={accordion.toggle}
                leading={<span className="code-badge">{sub.code}</span>}
                title={sub.name}
                trailing={
                  <StatusBadge variant="success" dot>
                    Vinculada
                  </StatusBadge>
                }
              >
                <div className="swiss-accordion__meta-grid">
                  <div className="swiss-accordion__meta-block">
                    <span className="eyebrow">Sigla</span>
                    <span className="swiss-accordion__meta-value mono">{sub.code}</span>
                  </div>
                  <div className="swiss-accordion__meta-block">
                    <span className="eyebrow">Disciplina</span>
                    <span className="swiss-accordion__meta-value">{sub.name}</span>
                  </div>
                </div>
              </AccordionItem>
            ))}
          </div>
        )}
      </section>

      <Alert variant="info">
        Alterações de matérias e impedimentos após o cadastro inicial passam por aprovação da
        direção ou supervisão.
      </Alert>

      {/* Modal 3-Zonas: Solicitar Alteração de Matérias */}
      {modalOpen && (
        <div
          className="swiss-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="req-sub-title"
          onClick={() => !submitting && setModalOpen(false)}
        >
          <form
            className="swiss-modal"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitRequest}
          >
            <div className="swiss-modal__header">
              <div>
                <span className="eyebrow">Solicitação de alteração</span>
                <h2 id="req-sub-title" className="swiss-modal__title">
                  Alterar minhas matérias
                </h2>
                <p className="swiss-modal__subtitle">
                  Selecione as disciplinas que você leciona e envie para aprovação da gestão.
                </p>
              </div>
              <button
                type="button"
                className="swiss-icon-btn"
                onClick={() => setModalOpen(false)}
                disabled={submitting}
                aria-label="Fechar modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__body">
              {error && <Alert variant="error">{error}</Alert>}

              <div className="ui-field">
                <span className="ui-label">Disciplinas da escola ({selectedIds.length} selecionada(s))</span>
                {loadingSubjects ? (
                  <span className="muted-text">Carregando disciplinas...</span>
                ) : (
                  <div className="swiss-teacher-picker">
                    {allSubjects.map((s) => {
                      const active = selectedIds.includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`swiss-teacher-option ${active ? 'is-selected' : ''}`}
                          onClick={() => toggleSubject(s.id)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span className="code-badge">{s.code}</span>
                            <strong style={{ fontSize: 13 }}>{s.name}</strong>
                          </div>
                          <StatusBadge variant={active ? 'success' : 'neutral'}>
                            {active ? 'Selecionada' : 'Não leciona'}
                          </StatusBadge>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <InputField
                id="sub-req-notes"
                label="Observação para a gestão (opcional)"
                placeholder="Ex.: Passei a lecionar Física neste semestre"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="swiss-modal__hairline" />

            <div className="swiss-modal__footer">
              <Button
                type="button"
                variant="secondary"
                className="btn-sm"
                onClick={() => setModalOpen(false)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="primary"
                className="btn-sm"
                isLoading={submitting}
                disabled={selectedIds.length === 0 || loadingSubjects}
              >
                Enviar solicitação
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
