export interface SubjectPastelTheme {
  bg: readonly [number, number, number];
  accent: readonly [number, number, number];
  pillStroke: readonly [number, number, number];
}

// Paleta unificada de 14 tons pastéis suaves (usada nos calendários em tela e no relatório PDF)
export const SUBJECT_PASTEL_PALETTE: readonly SubjectPastelTheme[] = [
  { bg: [236, 253, 245], accent: [4, 120, 87], pillStroke: [167, 243, 208] }, // 0: Verde Jade suave
  { bg: [240, 249, 255], accent: [3, 105, 161], pillStroke: [186, 230, 253] }, // 1: Azul Céu suave
  { bg: [255, 251, 235], accent: [180, 83, 9], pillStroke: [253, 230, 138] }, // 2: Âmbar suave
  { bg: [245, 243, 255], accent: [109, 40, 217], pillStroke: [221, 214, 254] }, // 3: Lavanda suave
  { bg: [255, 241, 242], accent: [190, 18, 60], pillStroke: [254, 205, 211] }, // 4: Rosa suave
  { bg: [240, 253, 250], accent: [15, 118, 110], pillStroke: [153, 246, 228] }, // 5: Turquesa suave
  { bg: [255, 247, 237], accent: [194, 65, 12], pillStroke: [254, 215, 170] }, // 6: Pêssego suave
  { bg: [238, 242, 255], accent: [67, 56, 202], pillStroke: [199, 210, 254] }, // 7: Índigo suave
  { bg: [247, 254, 231], accent: [77, 124, 15], pillStroke: [217, 249, 157] }, // 8: Lima suave
  { bg: [253, 244, 255], accent: [162, 28, 175], pillStroke: [245, 208, 254] }, // 9: Orquídea suave
  { bg: [236, 254, 255], accent: [14, 116, 144], pillStroke: [165, 243, 252] }, // 10: Ciano gelo
  { bg: [254, 252, 232], accent: [161, 98, 7], pillStroke: [254, 240, 138] }, // 11: Amarelo manteiga
  { bg: [253, 242, 248], accent: [190, 24, 93], pillStroke: [251, 207, 232] }, // 12: Flor de cerejeira
  { bg: [241, 245, 249], accent: [51, 65, 85], pillStroke: [203, 213, 225] }, // 13: Ardósia suave
];

export interface SubjectColorKeyInput {
  subjectId: string;
  subjectName: string;
}

/**
 * Mapeia cada disciplina única para um índice determinístico (0..13) ordenado
 * alfabeticamente por nome, evitando colisões de cor dentro da mesma turma/escola.
 */
export function buildSubjectColorIndexMap(
  subjects: SubjectColorKeyInput[],
): Map<string, number> {
  const unique = new Map<string, string>();
  for (const s of subjects) {
    if (s.subjectId && !unique.has(s.subjectId)) {
      unique.set(s.subjectId, s.subjectName || s.subjectId);
    }
  }

  const sortedIds = Array.from(unique.entries())
    .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    .map(([id]) => id);

  const indexMap = new Map<string, number>();
  sortedIds.forEach((subjectId, idx) => {
    indexMap.set(subjectId, idx % SUBJECT_PASTEL_PALETTE.length);
  });
  return indexMap;
}

export function getSubjectPastelClass(
  subjectId: string,
  colorIndexMap: Map<string, number>,
): string {
  const idx = colorIndexMap.get(subjectId) ?? 0;
  return `subj-pastel-${idx}`;
}
