let counter = 0;

export function makeActionId(): string {
  if (typeof crypto !== 'undefined' && 'getRandomValues' in crypto) {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (value) =>
      value.toString(16).padStart(2, '0'),
    ).join('');
  }
  counter += 1;
  return `a${Date.now().toString(36)}${counter.toString(36)}`;
}
