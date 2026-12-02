// The languages OCR reads: the 20 most spoken in the world that the reader has a model for (Chinese in both its
// scripts), shipped with SceneBrick (and PDFBrick) so reading works offline. Nigerian Pidgin and Hausa are written in Latin letters,
// which the English model reads; there is no model of their own.
export const OCR_LANGS: [code: string, name: string][] = [
  ['eng', 'English'], ['chi_sim', 'Chinese (Simplified)'], ['chi_tra', 'Chinese (Traditional)'], ['hin', 'Hindi'],
  ['spa', 'Spanish'], ['ara', 'Arabic'], ['fra', 'French'], ['ben', 'Bengali'], ['por', 'Portuguese'], ['rus', 'Russian'],
  ['urd', 'Urdu'], ['ind', 'Indonesian'], ['deu', 'German'], ['jpn', 'Japanese'], ['mar', 'Marathi'], ['tel', 'Telugu'],
  ['tur', 'Turkish'], ['tam', 'Tamil'], ['vie', 'Vietnamese'], ['kor', 'Korean'], ['ita', 'Italian'],
];
export const langName = (code: string) => code.split('+').map(c => OCR_LANGS.find(l => l[0] === c)?.[1] ?? c).join(' and ');
