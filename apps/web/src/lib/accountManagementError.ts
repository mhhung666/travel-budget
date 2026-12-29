export class AccountManagementError extends Error {
  constructor(public code: 'UNAUTHORIZED' | 'RESOURCE_CHANGED' | 'VALIDATION_ERROR') {
    super(code);
  }
}
