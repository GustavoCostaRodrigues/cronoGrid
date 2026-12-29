import { jsPDF } from 'jspdf';
import appLogo from '@/assets/app-logo.png';
import type {
  ClassDayScheduleInfo,
  ClassGroupDetail,
  ClassScheduleResponse,
  ClassScheduleSlot,
  ScheduleEntry,
} from '@/modules/identity/types/auth.types';

const DAY_SHORT: Record<number, string> = {
  1: 'Segunda',
  2: 'Terça',
  3: 'Quarta',
  4: 'Quinta',
  5: 'Sexta',
  6: 'Sábado',
  7: 'Domingo',
};

const PALETTE = {
  pageBg: [255, 255, 255] as const,
  subtleFill: [244, 244, 245] as const,
  stroke: [228, 228, 231] as const,
  strokeStrong: [212, 212, 216] as const,
  textPrimary: [9, 9, 11] as const,
  textSecondary: [82, 82, 91] as const,
  textMuted: [113, 113, 122] as const,
  emptyText: [161, 161, 170] as const,
  primary: [4, 108, 85] as const,
  infoBg: [236, 253, 245] as const,
  infoStroke: [167, 243, 208] as const,
  warnBg: [255, 251, 235] as const,
  warnStroke: [253, 230, 138] as const,
  warnText: [180, 83, 9] as const,
};

type TimelineItem =
  | {
      kind: 'slot';
      slot: ClassScheduleSlot;
      entry: ScheduleEntry | undefined;
      isExtraSlot: boolean;
    }
  | {
      kind: 'break';
      label: string;
      startTime: string;
      endTime: string;
    };

let cachedLogoDataUrl: string | null | undefined;

async function loadLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl !== undefined) return cachedLogoDataUrl;

  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Falha ao carregar logo'));
      img.src = appLogo;
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 256;
    canvas.height = img.naturalHeight || 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      cachedLogoDataUrl = null;
      return null;
    }
    ctx.drawImage(img, 0, 0);
    cachedLogoDataUrl = canvas.toDataURL('image/png');
    return cachedLogoDataUrl;
  } catch {
    cachedLogoDataUrl = null;
    return null;
  }
}

function fitText(doc: jsPDF, text: string, maxWidthMm: number): string {
  if (!text) return '';
  if (doc.getTextWidth(text) <= maxWidthMm) return text;
  const ellipsis = '...';
  let trimmed = text;
  while (trimmed.length > 1 && doc.getTextWidth(`${trimmed}${ellipsis}`) > maxWidthMm) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed.trimEnd()}${ellipsis}`;
}

function sanitizeFileName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function buildDayInfoMap(
  schedule: ClassScheduleResponse,
  groupDetail?: ClassGroupDetail | null,
): Map<number, ClassDayScheduleInfo> {
  const map = new Map<number, ClassDayScheduleInfo>();

  if (schedule.daySchedules && schedule.daySchedules.length > 0) {
    for (const ds of schedule.daySchedules) {
      map.set(ds.dayOfWeek, ds);
    }
    return map;
  }

  if (groupDetail) {
    for (const day of schedule.schoolDays) {
      const ov = groupDetail.dayOverrides.find((o) => o.dayOfWeek === day);
      map.set(day, {
        dayOfWeek: day,
        startTime: ov ? ov.startTime : groupDetail.defaultStartTime,
        endTime: ov ? ov.endTime : groupDetail.defaultEndTime,
        lessonDurationMinutes: ov?.lessonDurationMinutes ?? groupDetail.lessonDurationMinutes,
        isExtraordinary: Boolean(ov),
        breaks: (ov?.breaks ?? groupDetail.breaks).map((b) => ({
          label: b.label || 'Intervalo',
          startTime: b.startTime,
          endTime: b.endTime,
        })),
      });
    }
  }

  return map;
}

function getBreakAfterSlot(
  slot: ClassScheduleSlot,
  nextSlot: ClassScheduleSlot | undefined,
  dayInfo: ClassDayScheduleInfo | undefined,
): { label: string; startTime: string; endTime: string } | null {
  if (!slot.hasBreakAfter) return null;
  if (slot.breakAfterStartTime && slot.breakAfterEndTime) {
    return {
      label: slot.breakAfterLabel || 'Intervalo',
      startTime: slot.breakAfterStartTime,
      endTime: slot.breakAfterEndTime,
    };
  }
  if (dayInfo && nextSlot) {
    const matched = dayInfo.breaks.find(
      (b) => b.startTime >= slot.endTime && b.endTime <= nextSlot.startTime,
    );
    if (matched) return matched;
  }
  return {
    label: 'Intervalo',
    startTime: slot.endTime,
    endTime: nextSlot?.startTime ?? '',
  };
}

export interface PdfScheduleInput {
  schedule: ClassScheduleResponse;
  groupDetail?: ClassGroupDetail | null;
}

export async function exportClassSchedulesPdf(options: {
  schoolName: string;
  items: PdfScheduleInput[];
  fileName?: string;
}): Promise<void> {
  const { schoolName, items, fileName } = options;
  if (items.length === 0) return;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const logoDataUrl = await loadLogoDataUrl();
  const emittedAt = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  const pageW = 297;
  const pageH = 210;
  const marginX = 12;
  const contentW = pageW - marginX * 2; // 273mm

  items.forEach((item, pageIndex) => {
    if (pageIndex > 0) doc.addPage('a4', 'landscape');

    const { schedule, groupDetail } = item;
    const dayInfoMap = buildDayInfoMap(schedule, groupDetail);

    const defaultStart =
      schedule.defaultStartTime ?? groupDetail?.defaultStartTime ?? '--:--';
    const defaultEnd = schedule.defaultEndTime ?? groupDetail?.defaultEndTime ?? '--:--';
    const defaultDur =
      schedule.defaultLessonDurationMinutes ?? groupDetail?.lessonDurationMinutes ?? 50;

    // -------------------------------------------------------------------------
    // 1. CABEÇALHO INSTITUCIONAL (Modern Swiss Clean)
    // -------------------------------------------------------------------------
    const headerTop = 10;
    let titleLeftX = marginX;

    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'PNG', marginX, headerTop + 0.5, 11.5, 11.5);
      titleLeftX = marginX + 14.5;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...PALETTE.textMuted);
    doc.text(
      `${schoolName.toUpperCase()}  ·  GRADE HORÁRIA SEMANAL`,
      titleLeftX,
      headerTop + 3.8,
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16.5);
    doc.setTextColor(...PALETTE.textPrimary);
    doc.text(fitText(doc, schedule.classGroupName, 145), titleLeftX, headerTop + 10.8);

    // Cartão resumo à direita do cabeçalho
    const metaCardW = 94;
    const metaCardH = 13.5;
    const metaCardX = pageW - marginX - metaCardW;
    const metaCardY = headerTop - 0.5;

    doc.setFillColor(...PALETTE.subtleFill);
    doc.setDrawColor(...PALETTE.stroke);
    doc.setLineWidth(0.3);
    doc.roundedRect(metaCardX, metaCardY, metaCardW, metaCardH, 1.8, 1.8, 'FD');

    const extraordinaryDays = Array.from(dayInfoMap.values()).filter((d) => d.isExtraordinary);

    doc.setFont('courier', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...PALETTE.textPrimary);
    doc.text(
      `Turno ${defaultStart}-${defaultEnd}  |  Aula ${defaultDur} min`,
      metaCardX + 4,
      metaCardY + 5.2,
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...PALETTE.textSecondary);
    const secondLine =
      extraordinaryDays.length > 0
        ? `${schedule.entries.length} aulas/sem · ${schedule.subjects.length} disc. · Extraord.: ${extraordinaryDays
            .map((d) => (DAY_SHORT[d.dayOfWeek] ?? '').slice(0, 3))
            .join(', ')}`
        : `${schedule.entries.length} aulas/semana  ·  ${schedule.subjects.length} disciplinas`;
    doc.text(fitText(doc, secondLine, metaCardW - 8), metaCardX + 4, metaCardY + 10.5);

    // Hairline de separação + detalhe arquitetural Verde Jade
    const dividerY = 26.5;
    doc.setDrawColor(...PALETTE.stroke);
    doc.setLineWidth(0.35);
    doc.line(marginX, dividerY, pageW - marginX, dividerY);

    doc.setFillColor(...PALETTE.primary);
    doc.rect(marginX, dividerY - 0.4, 30, 0.85, 'F');

    // -------------------------------------------------------------------------
    // 2. PREPARAÇÃO DAS COLUNAS E TIMELINES CRONOLÓGICAS
    // -------------------------------------------------------------------------
    const gridTop = 30.5;
    const footerLineY = pageH - 13.5;
    const gridBottom = footerLineY - 3.5;
    const gridTotalH = gridBottom - gridTop; // ~162.5mm

    const schoolDays = [...schedule.schoolDays].sort((a, b) => a - b);
    const entryMap = new Map<string, ScheduleEntry>();
    for (const e of schedule.entries) {
      entryMap.set(`${e.dayOfWeek}:${e.periodIndex}`, e);
    }

    const slotsByDay = new Map<number, ClassScheduleSlot[]>();
    for (const sl of schedule.slots) {
      const list = slotsByDay.get(sl.dayOfWeek) ?? [];
      list.push(sl);
      slotsByDay.set(sl.dayOfWeek, list);
    }
    for (const list of slotsByDay.values()) {
      list.sort((a, b) => a.periodIndex - b.periodIndex);
    }

    const timelinesByDay = new Map<number, TimelineItem[]>();
    let maxUnits = 1;

    for (const day of schoolDays) {
      const daySlots = slotsByDay.get(day) ?? [];
      const dayInfo = dayInfoMap.get(day);
      const isExtended =
        Boolean(dayInfo?.isExtraordinary) &&
        dayInfo?.startTime === defaultStart &&
        Boolean(dayInfo?.endTime && dayInfo.endTime > defaultEnd);

      const timeline: TimelineItem[] = [];
      let units = 0;

      daySlots.forEach((slot, idx) => {
        const entry = entryMap.get(`${slot.dayOfWeek}:${slot.periodIndex}`);
        const isExtraSlot = isExtended && slot.startTime >= defaultEnd;
        timeline.push({ kind: 'slot', slot, entry, isExtraSlot });
        units += 1;

        const brk = getBreakAfterSlot(slot, daySlots[idx + 1], dayInfo);
        if (brk) {
          timeline.push({ kind: 'break', ...brk });
          units += 0.34;
        }
      });

      timelinesByDay.set(day, timeline);
      if (units > maxUnits) maxUnits = units;
    }

    // -------------------------------------------------------------------------
    // 3. DESENHO DO CALENDÁRIO SEMANAL (Padrão visual da tela Grades Horárias)
    // -------------------------------------------------------------------------
    const colHeadH = 14;
    const bodyAvailableH = gridTotalH - colHeadH;
    const slotH = Math.min(24.5, Math.max(13.5, bodyAvailableH / maxUnits));
    const breakH = Math.max(6, slotH * 0.34);
    const usedBodyH = Math.min(bodyAvailableH, maxUnits * slotH);
    const actualGridH = colHeadH + usedBodyH;

    // Container externo do grid
    doc.setFillColor(...PALETTE.pageBg);
    doc.setDrawColor(...PALETTE.strokeStrong);
    doc.setLineWidth(0.35);
    doc.roundedRect(marginX, gridTop, contentW, actualGridH, 2, 2, 'FD');

    // Fundo do cabeçalho das colunas
    doc.setFillColor(...PALETTE.subtleFill);
    doc.roundedRect(marginX, gridTop, contentW, colHeadH, 2, 2, 'F');
    // Retângulo inferior do cabeçalho para ficar reto na base
    doc.rect(marginX, gridTop + colHeadH - 2, contentW, 2, 'F');

    const colCount = Math.max(1, schoolDays.length);
    const colW = contentW / colCount;

    // Hairline horizontal abaixo dos cabeçalhos de dia
    doc.setDrawColor(...PALETTE.strokeStrong);
    doc.setLineWidth(0.3);
    doc.line(marginX, gridTop + colHeadH, marginX + contentW, gridTop + colHeadH);

    schoolDays.forEach((day, colIdx) => {
      const colX = marginX + colIdx * colW;
      const dayInfo = dayInfoMap.get(day);
      const daySlots = slotsByDay.get(day) ?? [];
      const isExtraordinary = Boolean(dayInfo?.isExtraordinary);
      const isExtended =
        isExtraordinary &&
        dayInfo?.startTime === defaultStart &&
        Boolean(dayInfo?.endTime && dayInfo.endTime > defaultEnd);

      // Divisória vertical entre dias
      if (colIdx > 0) {
        doc.setDrawColor(...PALETTE.stroke);
        doc.setLineWidth(0.28);
        doc.line(colX, gridTop, colX, gridTop + actualGridH);
      }

      // Filete superior âmbar em dias extraordinários / turno estendido
      if (isExtraordinary) {
        doc.setFillColor(...PALETTE.warnText);
        doc.rect(colX + 0.2, gridTop + 0.15, colW - 0.4, 0.9, 'F');
      }

      // Nome do dia
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...PALETTE.textPrimary);
      doc.text(DAY_SHORT[day] ?? `Dia ${day}`, colX + 3.5, gridTop + 6);

      // Pill Extraordinário / Turno Estendido no cabeçalho do dia
      if (isExtraordinary) {
        const tagText = isExtended ? 'ESTENDIDO' : 'EXTRAORD.';
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.8);
        const tagW = doc.getTextWidth(tagText) + 3.4;
        const tagX = colX + colW - tagW - 3;
        const tagY = gridTop + 2.6;
        doc.setFillColor(...PALETTE.warnBg);
        doc.setDrawColor(...PALETTE.warnStroke);
        doc.setLineWidth(0.25);
        doc.roundedRect(tagX, tagY, tagW, 4.3, 0.8, 0.8, 'FD');
        doc.setTextColor(...PALETTE.warnText);
        doc.text(tagText, tagX + 1.7, tagY + 3.1);
      }

      // Horário do dia + duração
      const dayClock = dayInfo
        ? `${dayInfo.startTime}-${dayInfo.endTime}`
        : daySlots.length > 0
          ? `${daySlots[0].startTime}-${daySlots[daySlots.length - 1].endTime}`
          : '--:--';
      const durText = `${dayInfo?.lessonDurationMinutes ?? defaultDur}m`;

      doc.setFont('courier', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...PALETTE.textMuted);
      doc.text(dayClock, colX + 3.5, gridTop + 11);
      doc.text(durText, colX + colW - 3.5, gridTop + 11, { align: 'right' });

      // Células cronológicas (aulas + intervalos)
      const timeline = timelinesByDay.get(day) ?? [];
      let cursorY = gridTop + colHeadH;

      timeline.forEach((node, nodeIdx) => {
        const isLast = nodeIdx === timeline.length - 1;

        if (node.kind === 'break') {
          doc.setFillColor(...PALETTE.subtleFill);
          doc.rect(colX + 0.2, cursorY, colW - 0.4, breakH, 'F');

          // Hairline inferior do intervalo
          doc.setDrawColor(...PALETTE.stroke);
          doc.setLineWidth(0.25);
          doc.line(colX, cursorY + breakH, colX + colW, cursorY + breakH);

          const textY = cursorY + breakH / 2 + 1.1;
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.2);
          doc.setTextColor(...PALETTE.textMuted);
          doc.text(fitText(doc, node.label.toUpperCase(), colW * 0.48), colX + 3.5, textY);

          doc.setFont('courier', 'normal');
          doc.setFontSize(6.5);
          const brkClock = node.endTime ? `${node.startTime}-${node.endTime}` : node.startTime;
          doc.text(brkClock, colX + colW - 3.5, textY, { align: 'right' });

          cursorY += breakH;
          return;
        }

        // Nó de aula (slot)
        const { slot, entry, isExtraSlot } = node;

        // Hairline inferior da célula
        if (!isLast || cursorY + slotH < gridTop + actualGridH - 1) {
          doc.setDrawColor(...PALETTE.stroke);
          doc.setLineWidth(0.25);
          doc.line(colX, cursorY + slotH, colX + colW, cursorY + slotH);
        }

        const padX = 4.2;
        const innerW = colW - padX - 3.2;

        if (entry) {
          // Filete lateral esquerdo Verde Jade (3px equivalente)
          doc.setFillColor(...PALETTE.primary);
          doc.rect(colX + 0.25, cursorY + 2.2, 0.95, slotH - 4.4, 'F');

          // Linha 1: horário em Consolas + sigla/EXTRA
          const line1Y = cursorY + Math.min(4.8, slotH * 0.26);
          doc.setFont('courier', 'normal');
          doc.setFontSize(6.8);
          doc.setTextColor(...PALETTE.textMuted);
          doc.text(`${slot.startTime}-${slot.endTime}`, colX + padX, line1Y);

          // Badge discreta à direita (EXTRA ou sigla da disciplina)
          const badgeLabel = isExtraSlot ? 'EXTRA' : entry.subjectCode;
          doc.setFont('courier', 'bold');
          doc.setFontSize(5.8);
          const badgeW = doc.getTextWidth(badgeLabel) + 2.8;
          const badgeX = colX + colW - badgeW - 3;
          const badgeY = line1Y - 3;

          if (isExtraSlot) {
            doc.setFillColor(...PALETTE.warnBg);
            doc.setDrawColor(...PALETTE.warnStroke);
            doc.setTextColor(...PALETTE.warnText);
          } else {
            doc.setFillColor(...PALETTE.infoBg);
            doc.setDrawColor(...PALETTE.infoStroke);
            doc.setTextColor(...PALETTE.primary);
          }
          doc.setLineWidth(0.2);
          doc.roundedRect(badgeX, badgeY, badgeW, 3.8, 0.7, 0.7, 'FD');
          doc.text(badgeLabel, badgeX + 1.4, badgeY + 2.75);

          // Linha 2: Nome da disciplina
          const line2Y = cursorY + Math.min(10.2, slotH * 0.56);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(slotH >= 18 ? 9.2 : 8.2);
          doc.setTextColor(...PALETTE.textPrimary);
          doc.text(fitText(doc, entry.subjectName, innerW), colX + padX, line2Y);

          // Linha 3: Nome do professor
          const line3Y = cursorY + Math.min(14.6, slotH * 0.8);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(slotH >= 18 ? 7.6 : 6.9);
          doc.setTextColor(...PALETTE.textSecondary);
          doc.text(fitText(doc, entry.teacherName, innerW), colX + padX, line3Y);
        } else {
          // Horário vago
          const line1Y = cursorY + Math.min(4.8, slotH * 0.28);
          doc.setFont('courier', 'normal');
          doc.setFontSize(6.8);
          doc.setTextColor(...PALETTE.emptyText);
          doc.text(`${slot.startTime}-${slot.endTime}`, colX + padX, line1Y);

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.text('Horário vago', colX + padX, cursorY + slotH * 0.62);
        }

        cursorY += slotH;
      });
    });

    // Re-traça borda externa nítida sobre as extremidades das células
    doc.setDrawColor(...PALETTE.strokeStrong);
    doc.setLineWidth(0.35);
    doc.roundedRect(marginX, gridTop, contentW, actualGridH, 2, 2, 'S');

    // -------------------------------------------------------------------------
    // 4. RODAPÉ DA PÁGINA
    // -------------------------------------------------------------------------
    doc.setDrawColor(...PALETTE.stroke);
    doc.setLineWidth(0.25);
    doc.line(marginX, footerLineY, pageW - marginX, footerLineY);

    const footerTextY = footerLineY + 4.8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...PALETTE.textMuted);
    doc.text(`ScheduleApp  ·  ${schoolName}`, marginX, footerTextY);

    doc.text(`Emitido em ${emittedAt}`, pageW / 2, footerTextY, { align: 'center' });

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(...PALETTE.textSecondary);
    doc.text(`Página ${pageIndex + 1} de ${items.length}`, pageW - marginX, footerTextY, {
      align: 'right',
    });
  });

  const finalName =
    fileName ??
    (items.length === 1
      ? `Grade_${sanitizeFileName(items[0].schedule.classGroupName)}.pdf`
      : `Grades_${sanitizeFileName(schoolName)}_Todas_Turmas.pdf`);

  doc.save(finalName);
}
