const ARABIC_OPTION_LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];

export function quizOptionLetter(index: number, isAr: boolean) {
  return isAr ? ARABIC_OPTION_LETTERS[index] ?? String(index + 1)
    : index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

export function localizedTrueFalse(option: string, isAr: boolean) {
  switch (option.trim().toLowerCase()) {
    case 'true':
    case 'صح':
    case 'صحيح':
    case 'صواب':
      return isAr ? 'صح' : 'True';
    case 'false':
    case 'خطأ':
    case 'خطا':
      return isAr ? 'خطأ' : 'False';
    default:
      return option;
  }
}
