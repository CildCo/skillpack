export class SkillpackError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'CONFIG'
      | 'ENVIRONMENT'
      | 'PERMISSION'
      | 'INVALID_SKILL'
      | 'CONFLICT'
      | 'AUDIT',
  ) {
    super(message);
    this.name = 'SkillpackError';
  }
}
