// Freier Text und „Heute“.

// Im Format TT.MM.JJJJ.
export function todayString(date = new Date()) {
  const two = (value) => String(value).padStart(2, '0');
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}`;
}
